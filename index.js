// dsh-conversation-editor — Host half.
//
// The session log is append-only, so both features append standard surface
// replacement events (the same mechanism as /compact):
//   - rewind  : one user/message marker whose surfaceOp replaces [target..end]
//   - edit    : one message event whose surfaceOp replaces a single node
//
// Routes (same-origin fetch from the client half):
//   /api/dsh-conversation-editor/v1/health
//   /api/dsh-conversation-editor/v1/candidates
//   /api/dsh-conversation-editor/v1/preview        (rewind preview)
//   /api/dsh-conversation-editor/v1/commit         (rewind commit)
//   /api/dsh-conversation-editor/v1/edit-preview
//   /api/dsh-conversation-editor/v1/edit-commit
import z from '@deepseek-ai/schemastery'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { existsSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'dsh-conversation-editor'
export const inject = ['settings']

// ---------------------------------------------------------------------------
// Marker identity. A producer owns its source `kind` (MessageSourceMap is
// merge-extensible). The rewind marker is a user/message with truly empty
// content (`[]`): DSH 0.4 accepts empty user messages and the provider
// serializers drop them before the request, so the marker never reaches the
// model as an "(empty message)" user turn (dsh-rewind #140 / #141 switched to
// the same shape). A non-empty placeholder would leak into the model context
// on every rewind and accumulate across consecutive rewinds.
// ---------------------------------------------------------------------------
const SOURCE_KIND = 'dsh-conversation-editor'
const markerSource = () => Object.freeze({ kind: SOURCE_KIND, dshce: { op: 'rewind' } })
/** Edit metadata nested in the source. Edited USER messages keep
 *  source.kind 'user' so human-message consumers (dsh-rewind boundaries,
 *  candidate lists, inbox presentation) keep recognizing them. */
const editSource = (kind, meta) => Object.freeze({ kind, dshce: { op: 'edit', ...meta } })
const editUserSource = (meta) => Object.freeze({ kind: 'user', dshce: { op: 'edit', ...meta } })

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const DEFAULT_MAX_FILE_BYTES = 8 * 1024 * 1024

export const Config = z.object({
  rewindEngine: z.union(['auto', 'builtin', 'dsh-rewind']).default('auto').volatile(),
  fileCheckpointingEnabled: z.boolean().default(true).volatile(),
  maxFileBytes: z.number().step(1).min(0).default(DEFAULT_MAX_FILE_BYTES),
})

// ---------------------------------------------------------------------------
// Stable contract vocabulary
// ---------------------------------------------------------------------------
const CONTRACT_VERSION = 1
const HEALTH_PATH = '/api/dsh-conversation-editor/v1/health'
const CANDIDATES_PATH = '/api/dsh-conversation-editor/v1/candidates'
const PREVIEW_PATH = '/api/dsh-conversation-editor/v1/preview'
const COMMIT_PATH = '/api/dsh-conversation-editor/v1/commit'
const EDIT_PREVIEW_PATH = '/api/dsh-conversation-editor/v1/edit-preview'
const EDIT_COMMIT_PATH = '/api/dsh-conversation-editor/v1/edit-commit'
const REPAIR_PATH = '/api/dsh-conversation-editor/v1/repair'

const CONTRACT_STATUS = {
  'bad-request': 400,
  'session-not-found': 404,
  'target-missing': 404,
  'head-changed': 409,
  'turn-running': 409,
  'commit-in-flight': 409,
  unsupported: 422,
  internal: 500,
}

class EngineFailure extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
    this.name = 'EngineFailure'
  }
}

// ---------------------------------------------------------------------------
// Rewind planning (pure, unit-testable)
// ---------------------------------------------------------------------------
const CANDIDATE_PREVIEW_CHARS = 80
const DEFAULT_CANDIDATE_LIMIT = 100

function isHumanUserMessageEvent(event) {
  return event.type === 'user/message' && event.data?.source?.kind === 'user'
}

function messageText(message) {
  return (message?.content ?? [])
    .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .join('')
}

function messagePreview(message) {
  const text = messageText(message).replace(/\s+/g, ' ').trim()
  return text.length <= CANDIDATE_PREVIEW_CHARS ? text : `${text.slice(0, CANDIDATE_PREVIEW_CHARS - 1)}\u2026`
}

export function listRewindCandidates(events, surface, limit = DEFAULT_CANDIDATE_LIMIT) {
  const onSurface = new Map()
  for (let i = 0; i < surface.length; i++) onSurface.set(surface[i], i)
  const candidates = []
  for (let i = events.length - 1; i >= 0 && candidates.length < limit; i--) {
    const event = events[i]
    if (!isHumanUserMessageEvent(event)) continue
    if (!onSurface.has(event.seq)) continue
    candidates.push({ seq: event.seq, time: event.time, preview: messagePreview(event.data) })
  }
  return candidates
}

function planRewind(events, surface, targetSeq) {
  const targetEvent = events.find((event) => event.seq === targetSeq)
  if (targetEvent === undefined) throw new EngineFailure('target-missing', `no session event at seq ${targetSeq}`)
  if (!isHumanUserMessageEvent(targetEvent)) {
    throw new EngineFailure('target-missing', `session event at seq ${targetSeq} is not a user message boundary (${targetEvent.type})`)
  }
  const targetIndex = surface.indexOf(targetSeq)
  if (targetIndex === -1) {
    throw new EngineFailure('target-missing', `user message at seq ${targetSeq} is no longer in the model context (shadowed by compaction)`)
  }
  const shadowedSeqs = surface.slice(targetIndex)
  return {
    targetSeq,
    targetIndex,
    shadowedSeqs,
    surfaceStart: shadowedSeqs[0],
    surfaceEnd: shadowedSeqs[shadowedSeqs.length - 1],
  }
}

// ---------------------------------------------------------------------------
// Quiescence helpers
// ---------------------------------------------------------------------------
const QUIESCE_TIMEOUT_MS = 5000

async function waitForAgentIdle(agent, signal, timeoutMs = QUIESCE_TIMEOUT_MS) {
  if (signal?.aborted === true) return false
  let timer
  let onAbort
  try {
    await Promise.race([
      agent.whenIdle(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('idle wait timed out')), timeoutMs)
        onAbort = () => reject(new Error('idle wait aborted'))
        signal?.addEventListener('abort', onAbort, { once: true })
      }),
    ])
    return true
  } catch {
    return false
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort)
  }
}

function dropPendingSteering(agent) {
  for (const message of [...agent.inbox.nextStep]) {
    agent.inbox.remove(message.id)
  }
}

function isSubagentSession(session) {
  const header = session.header
  return header.origin === 'subagent' || (header.delegationDepth ?? 0) > 0
}

// ---------------------------------------------------------------------------
// Edit planning (pure)
// ---------------------------------------------------------------------------
function editableFacts(event) {
  if (event.type === 'user/message') {
    const content = event.data.content ?? []
    const text = content
      .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
      .join('')
    const attachments = content.filter((block) => block.type !== 'text')
    return { kind: 'user', text, reasoning: '', attachments: attachments.length, messageId: event.data.id }
  }
  if (event.type === 'assistant/message') {
    const content = event.data.message.content ?? []
    let text = content
      .filter((block) => block.type === 'text')
      .map((block) => (typeof block.text === 'string' ? block.text : ''))
      .join('\n\n')
    let reasoning = content
      .filter((block) => block.type === 'reasoning')
      .map((block) => (typeof block.text === 'string' ? block.text : ''))
      .join('\n\n')
    // Some adapters land multi-block reasoning only in the raw provider
    // stream while the durable content blocks stay empty; reconstruct from
    // the stream so the edit dialog never opens empty for a reply that
    // visibly carries reasoning.
    if (text.trim() === '') text = streamTextOf(event, 'text')
    if (reasoning.trim() === '') reasoning = streamTextOf(event, 'reasoning')
    return { kind: 'assistant', text, reasoning, attachments: 0, messageId: event.data.message.id }
  }
  return undefined
}

/** Reconstruct one block kind's text from the raw provider stream. */
function streamTextOf(event, kind) {
  const stream = event.data?.stream
  if (!Array.isArray(stream)) return ''
  const complete = []
  const deltas = []
  for (const entry of stream) {
    if (entry?.type !== 'chunk') continue
    const chunk = entry.chunk
    if (chunk?.type === 'block-end' && chunk.block?.type === kind && typeof chunk.block.text === 'string') {
      complete.push(chunk.block.text)
    } else if (chunk?.type === `${kind}-delta` && typeof chunk.text === 'string') {
      deltas.push(chunk.text)
    }
  }
  return complete.length > 0 ? complete.join('\n\n') : deltas.join('')
}

function rebuildUserContent(original, text) {
  const blocks = [...original]
  const index = blocks.findIndex((block) => block.type === 'text')
  if (index === -1) {
    if (text !== '') blocks.unshift({ type: 'text', text })
    return blocks
  }
  blocks[index] = { ...blocks[index], text }
  return blocks
}

function rebuildAssistantContent(original, { text, reasoning }) {
  // Empty input means "clear that part", not "keep the original": drop the old
  // reasoning/text blocks and rebuild them from the submitted values.
  const blocks = []
  for (const block of original) {
    if (block.type === 'reasoning' || block.type === 'text') continue
    blocks.push(block)
  }
  if (reasoning !== '') blocks.unshift({ type: 'reasoning', text: reasoning })
  if (text !== '') blocks.push({ type: 'text', text })
  return blocks
}

// ---------------------------------------------------------------------------
// Protected session-log rewrite (assistant edits only).
//
// assistant/message cannot be a surface replacement (framework rule), so
// editing an assistant reply keeps its role only by rewriting the committed
// event. The rewrite is defensive, mirroring the proven dsh-message-amend
// approach: decode the multi-frame zstd artifact, modify one row, re-encode
// atomically, verify by re-reading, roll back on failure, then sync the live
// in-memory log and bump the derived-history cache generation.
// ---------------------------------------------------------------------------
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

function dshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  return join(process.env.HOME || homedir(), '.dsh')
}

function decompressFrames(buf) {
  const starts = []
  for (let i = buf.indexOf(ZSTD_MAGIC); i >= 0; i = buf.indexOf(ZSTD_MAGIC, i + ZSTD_MAGIC.length)) starts.push(i)
  if (starts.length === 0) return zstdDecompressSync(buf)
  if (starts.length === 1 && starts[0] === 0) return zstdDecompressSync(buf)
  const parts = []
  let k = 0
  while (k < starts.length) {
    let endIdx = k + 1
    let decoded = null
    while (endIdx <= starts.length) {
      const end = endIdx < starts.length ? starts[endIdx] : buf.length
      try {
        decoded = zstdDecompressSync(buf.subarray(starts[k], end))
        break
      } catch {
        endIdx += 1
      }
    }
    if (decoded !== null) {
      parts.push(decoded)
      k = endIdx
    } else {
      k += 1
    }
  }
  return Buffer.concat(parts)
}

function findSessionArtifact(sessionId) {
  const root = join(dshHome(), 'sessions')
  if (!existsSync(root)) return undefined
  for (const ws of readdirSync(root)) {
    const file = join(root, ws, sessionId, 'session.v4.jsonl.zstd')
    if (existsSync(file)) return file
  }
  return undefined
}

function parseArtifactRows(bytes) {
  const text = decompressFrames(bytes).toString('utf8')
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

function encodeArtifactRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('session log is empty')
  if (!rows[0] || rows[0].type !== 'session') throw new Error('session log must start with a session header row')
  const headerFrame = zstdCompressSync(Buffer.from(`${JSON.stringify(rows[0])}\n`, 'utf8'))
  const body = rows.slice(1).map((row) => `${JSON.stringify(row)}\n`).join('')
  if (body === '') return headerFrame
  return Buffer.concat([headerFrame, zstdCompressSync(Buffer.from(body, 'utf8'))])
}

function atomicWriteBytes(file, bytes) {
  const tmp = `${file}.dshce-tmp`
  try {
    writeFileSync(tmp, bytes)
    renameSync(tmp, file)
  } catch (error) {
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw error
  }
}

function deepFreezeJson(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) deepFreezeJson(value[key])
  }
  return value
}

function syncLiveLog(target, seq, nextEvent) {
  let changed = 0
  const log = Reflect.get(target, 'log')
  if (Array.isArray(log) && log[seq]?.seq === seq) {
    log[seq] = nextEvent
    changed += 1
  }
  const data = Reflect.get(target, 'data')
  const dataEvents = data === undefined || data === null ? undefined : Reflect.get(data, 'events')
  if (Array.isArray(dataEvents)) {
    const at = dataEvents.findIndex((entry) => entry?.seq === seq)
    if (at >= 0) {
      dataEvents[at] = nextEvent
      changed += 1
    }
  }
  try {
    if (Reflect.has(target, 'eventsSnapshot')) Reflect.set(target, 'eventsSnapshot', undefined)
  } catch { /* ignore */ }
  try {
    if (data !== undefined && data !== null && Reflect.has(data, 'eventsSnapshot')) Reflect.set(data, 'eventsSnapshot', undefined)
  } catch { /* ignore */ }
  return changed
}

function bumpDerivedGeneration(target) {
  try {
    const surfaceManager = Reflect.get(target, 'surfaceManager')
    const state = surfaceManager === undefined || surfaceManager === null ? undefined : Reflect.get(surfaceManager, '_state')
    if (state !== undefined && state !== null && Number.isInteger(state.contentGeneration)) {
      state.contentGeneration += 1
      return state.contentGeneration
    }
  } catch { /* ignore */ }
  return undefined
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------
export class ConversationEditorEngine {
  /** Sessions with a commit (rewind or edit) currently executing. */
  inflight = new Set()

  constructor(deps = {}) {
    this.log = deps.log ?? (() => {})
    this.flushSession = deps.flushSession ?? (async () => true)
    this.sessionsStore = deps.sessionsStore ?? (() => undefined)
    this.sessionPersistence = deps.sessionPersistence ?? (() => undefined)
  }

  isCommitting(sessionId) {
    return this.inflight.has(sessionId)
  }

  async preview(session, seq) {
    try {
      const events = await session.readEvents()
      planRewind(events, session.surface.nodes, seq)
      const target = events.find((event) => event.seq === seq)
      const targetData = target?.data ?? { content: [] }
      return {
        ok: true,
        value: {
          headSeq: session.seq - 1,
          withdraw: {
            text: messageText(targetData),
            attachments: (targetData.content ?? []).filter((block) => block.type !== 'text'),
          },
          files: { available: false, reason: 'no-checkpoint' },
        },
      }
    } catch (error) {
      return this.failure(error)
    }
  }

  async commit(agent, { seq, headSeq, mode, signal }) {
    const session = agent.session
    const sessionId = session.id
    try {
      await this.repairLegacyEdits(agent).catch(() => { /* best-effort */ })
      const events0 = await session.readEvents()
      planRewind(events0, session.surface.nodes, seq)
      if (this.inflight.has(sessionId)) {
        throw new EngineFailure('commit-in-flight', `a conversation-editor commit is already running for session ${sessionId}`)
      }
      this.inflight.add(sessionId)
      try {
        const head = session.seq - 1
        if (head !== headSeq) {
          throw new EngineFailure('head-changed', `session head is ${head}, expected ${headSeq}`)
        }
        if (mode === 'files') {
          throw new EngineFailure('unsupported', 'file-only rewind is not supported yet')
        }
        if (agent.status !== 'idle') {
          agent.cancel({ kind: 'user' }, { keepInbox: true })
          const stopped = await waitForAgentIdle(agent, signal)
          if (!stopped) throw new EngineFailure('turn-running', 'the running turn did not stop in time')
        }
        if (signal?.aborted === true) throw new EngineFailure('turn-running', 'the commit was cancelled')
        const events = await session.readEvents()
        const plan = planRewind(events, session.surface.nodes, seq)
        dropPendingSteering(agent)
        // The marker rides a user/message: v4 format rules require
        // developer/message events to sit inside an open turn/step, which a
        // plugin can never satisfy after the turn closes, and would make the
        // session unreadable on the next restore.
        try {
          session.append('user/message', {
            role: 'user',
            id: `dshce-rewind-${Date.now()}`,
            content: [],
            source: markerSource(),
          }, {
            surfaceOp: { op: 'replace', startSeq: plan.surfaceStart, endSeq: plan.surfaceEnd },
            sourceEventSeqs: [...plan.shadowedSeqs],
          })
        } catch (error) {
          throw new EngineFailure('target-missing', `the surface rejected the rewind: ${error instanceof Error ? error.message : String(error)}`)
        }
        // Persist the marker promptly: the session-log writer may otherwise
        // hold it in memory, and a restart before its next flush would lose
        // the rewind.
        await this.flushSession(session).catch(() => { /* best-effort */ })
        const value = { conversation: { rewound: true } }
        if (mode === 'both') value.files = { applied: false, reason: 'no-checkpoint' }
        return { ok: true, value }
      } finally {
        this.inflight.delete(sessionId)
      }
    } catch (error) {
      return this.failure(error)
    }
  }

  async editPreview(session, seq) {
    try {
      const events = await session.readEvents()
      const event = events.find((candidate) => candidate.seq === seq)
      if (event === undefined) throw new EngineFailure('target-missing', `no session event at seq ${seq}`)
      const facts = editableFacts(event)
      if (facts === undefined) throw new EngineFailure('unsupported', `event at seq ${seq} (${event.type}) is not editable`)
      return { ok: true, value: { headSeq: session.seq - 1, ...facts } }
    } catch (error) {
      return this.failure(error)
    }
  }

  async editCommit(agent, { seq, headSeq, text, reasoning, signal }) {
    const session = agent.session
    const sessionId = session.id
    try {
      await this.repairLegacyEdits(agent).catch(() => { /* best-effort */ })
      const events0 = await session.readEvents()
      const event0 = events0.find((candidate) => candidate.seq === seq)
      if (event0 === undefined) throw new EngineFailure('target-missing', `no session event at seq ${seq}`)
      const facts0 = editableFacts(event0)
      if (facts0 === undefined) throw new EngineFailure('unsupported', `event at seq ${seq} (${event0.type}) is not editable`)
      if (this.inflight.has(sessionId)) {
        throw new EngineFailure('commit-in-flight', `a conversation-editor commit is already running for session ${sessionId}`)
      }
      this.inflight.add(sessionId)
      try {
        const head = session.seq - 1
        if (head !== headSeq) throw new EngineFailure('head-changed', `session head is ${head}, expected ${headSeq}`)
        if (signal?.aborted === true) throw new EngineFailure('turn-running', 'the edit was cancelled')
        if (agent.status !== 'idle') throw new EngineFailure('turn-running', 'stop the running turn before editing')
        const events = await session.readEvents()
        const event = events.find((candidate) => candidate.seq === seq)
        if (event === undefined || editableFacts(event) === undefined) {
          throw new EngineFailure('target-missing', `event at seq ${seq} is no longer editable`)
        }
        if (typeof text !== 'string' || typeof reasoning !== 'string') {
          throw new EngineFailure('bad-request', 'text and reasoning must be strings')
        }
        // Re-editing an edited message must keep the ORIGINAL durable position:
        // replacing a replacement with `editedSeq` = the previous replacement's
        // seq would re-anchor the row away from the original message position.
        const priorEditedSeq = event.type === 'user/message'
          && typeof event.data?.source?.dshce?.editedSeq === 'number'
          ? event.data.source.dshce.editedSeq
          : seq
        const meta = { editedSeq: priorEditedSeq, editedTime: event.time, editedMessageId: facts0.messageId, at: Date.now() }
        if (event.type === 'user/message') {
          // Keep the durable message identity and the human source kind, so a
          // later edit resolves the same message and human-message consumers
          // (dsh-rewind boundaries, candidate lists) keep recognizing it.
          const content = rebuildUserContent(event.data.content, text)
          const hasText = content.some((block) => block.type === 'text'
            && typeof block.text === 'string' && block.text.trim() !== '')
          const hasAttachments = content.some((block) => block.type !== 'text')
          if (!hasText && !hasAttachments) {
            throw new EngineFailure('bad-request', 'an edited user message must keep some content')
          }
          if (!session.surface.nodes.includes(seq)) {
            throw new EngineFailure('target-missing', `user message at seq ${seq} is no longer in the model context`)
          }
          try {
            session.append('user/message', {
              role: 'user',
              id: event.data.id,
              content,
              source: editUserSource(meta),
            }, {
              surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
              sourceEventSeqs: [seq],
            })
          } catch (error) {
            throw new EngineFailure('target-missing', `the surface rejected the edit: ${error instanceof Error ? error.message : String(error)}`)
          }
          await this.flushSession(session).catch(() => { /* best-effort */ })
          return { ok: true, value: { edited: true } }
        }
        // Assistant edits: rewrite the committed event so the model keeps the
        // assistant role; when the rewrite is unavailable, fall back to the
        // compliant developer/message correction note.
        if (text.trim() === '' && reasoning.trim() === '') {
          throw new EngineFailure('bad-request', 'an edited reply must keep some content')
        }
        const rewrite = await this.rewriteAssistantEdit(agent, event, { text, reasoning, signal })
        if (rewrite.ok) return rewrite
        this.log(`assistant rewrite unavailable (${rewrite.code}): falling back to append correction`)
        if (!session.surface.nodes.includes(seq)) {
          throw new EngineFailure('target-missing', 'the reply is no longer in the model context and its log cannot be rewritten')
        }
        try {
          // Same v4 constraint as the rewind marker: the correction must be a
          // user/message (developer/message outside an open step would make
          // the session unrestorable). Role degrades to user for this
          // fallback; the primary rewrite mode keeps the assistant role.
          session.append('user/message', {
            role: 'user',
            id: event.data.message.id,
            content: [{
              type: 'text',
              text: [
                reasoning === '' ? '' : `[edited reasoning]\n${reasoning}\n\n`,
                `[edited reply]\n${text}`,
              ].join(''),
            }],
            source: editSource(SOURCE_KIND, {
              ...meta,
              reply: text,
              reasoning,
              turn: event.data.turn,
              step: event.data.step,
            }),
          }, {
            surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
            sourceEventSeqs: [seq],
          })
        } catch (error) {
          throw new EngineFailure('target-missing', `the surface rejected the edit: ${error instanceof Error ? error.message : String(error)}`)
        }
        await this.flushSession(session).catch(() => { /* best-effort */ })
        return {
          ok: true,
          value: {
            edited: true,
            mode: 'append',
            seq,
            turn: event.data.turn,
            step: event.data.step,
            reply: text,
            reasoning,
          },
        }
      } finally {
        this.inflight.delete(sessionId)
      }
    } catch (error) {
      return this.failure(error)
    }
  }

  /**
   * Edit an assistant reply in place by rewriting the committed event, so the
   * model keeps seeing it as its own assistant message. Defensive: flush first,
   * atomic file rewrite with read-back verification and rollback, live-log
   * sync, derived-history generation bump, and a derived probe.
   */
  async rewriteAssistantEdit(agent, event, { text, reasoning, signal }) {
    const session = agent.session
    const sessionId = session.id
    const seq = event.seq
    if (signal?.aborted === true) throw new EngineFailure('turn-running', 'the edit was cancelled')
    if (agent.status !== 'idle') throw new EngineFailure('turn-running', 'stop the running turn before editing')

    const content = rebuildAssistantContent(event.data.message.content, { text, reasoning })
    const outcome = await this.commitRowRewrite(agent, (rows) => {
      const rowIndex = seq + 1
      const row = rows[rowIndex]
      if (row === undefined || row.seq !== seq || row.type !== 'assistant/message') {
        throw new EngineFailure('head-changed', 'the session log changed during the edit; try again')
      }
      rows[rowIndex] = structuredClone(row)
      rows[rowIndex].data.message.content = structuredClone(content)
      return {
        seqs: [seq],
        verify: (back) => {
          const target = back[rowIndex]
          return back.length === rows.length
            && back[0]?.type === 'session'
            && target !== undefined
            && target.seq === seq
            && JSON.stringify(target.data.message.content) === JSON.stringify(content)
        },
      }
    })

    let derived = false
    try {
      const messages = session.deriveMessages()
      derived = messages.some((message) => message.role === 'assistant'
        && Array.isArray(message.content)
        && message.content.some((block) => block.type === 'text' && block.text === text))
    } catch { /* probe failure is reported, not fatal */ }

    return {
      ok: true,
      value: {
        edited: true,
        mode: 'rewrite',
        kind: 'assistant',
        seq,
        turn: event.data.turn,
        step: event.data.step,
        reply: text,
        reasoning,
        diag: { synced: outcome.synced, generations: outcome.generations, derived },
      },
    }
  }

  /**
   * Repair edits written by earlier plugin versions whose source did not keep
   * the human `user` kind (breaking dsh-rewind boundaries and candidate
   * lists). Idempotent: rewrites only events carrying the legacy shapes.
   */
  async repairLegacyEdits(agent) {
    if (agent.status !== 'idle') return { repaired: 0, skipped: 'busy' }
    // Cheap gate over the live log: a session without legacy dshce shapes
    // skips the flush + full artifact rewrite entirely.
    const events = await agent.session.readEvents()
    const needsRepair = events.some((event) => {
      const source = event?.data?.source ?? event?.data?.message?.source
      if (source?.kind !== SOURCE_KIND) return false
      const op = source.op ?? source.dshce?.op
      if (op !== 'edit' && op !== 'rewind') return false
      return source.op !== undefined || event.type === 'developer/message'
    })
    if (!needsRepair) return { repaired: 0, skipped: 'clean' }
    const seqs = []
    const outcome = await this.commitRowRewrite(agent, (rows) => {
      for (let index = 1; index < rows.length; index++) {
        const row = rows[index]
        const source = row?.data?.source ?? row?.data?.message?.source
        if (source === undefined || source.kind !== SOURCE_KIND) continue
        const op = source.op
        if (op !== 'edit' && op !== 'rewind') continue
        // v4 format forbids developer/message markers outside an open
        // turn/step: convert any legacy developer marker/correction row to the
        // user/message form the current engine writes.
        if (row.type === 'developer/message') {
          const dshce = source.dshce ?? source
          const message = row.data.message
          rows[index] = structuredClone(row)
          if (op === 'rewind') {
            rows[index] = {
              ...rows[index],
              type: 'user/message',
              data: {
                role: 'user',
                id: message.id,
                content: [],
                source: { kind: SOURCE_KIND, dshce: { op: 'rewind' } },
              },
            }
          } else {
            const reply = typeof dshce.reply === 'string' ? dshce.reply : ''
            const reasoning = typeof dshce.reasoning === 'string' ? dshce.reasoning : ''
            const text = [
              reasoning === '' ? '' : `[edited reasoning]\n${reasoning}\n\n`,
              `[edited reply]\n${reply}`,
            ].join('')
            const rest = {}
            for (const key of Object.keys(dshce)) {
              if (key === 'op') continue
              rest[key] = dshce[key]
            }
            rows[index] = {
              ...rows[index],
              type: 'user/message',
              data: {
                role: 'user',
                id: message.id,
                content: text === '' ? [] : [{ type: 'text', text }],
                source: { kind: SOURCE_KIND, dshce: { op: 'edit', ...rest, turn: row.data.turn, step: row.data.step } },
              },
            }
          }
          seqs.push(row.seq)
          continue
        }
        const rest = {}
        for (const key of Object.keys(source)) {
          if (key === 'kind' || key === 'op') continue
          rest[key] = source[key]
        }
        const next = op === 'rewind'
          ? { kind: SOURCE_KIND, dshce: { op: 'rewind' } }
          : row.type === 'user/message'
            ? { kind: 'user', dshce: { op: 'edit', ...rest } }
            : { kind: SOURCE_KIND, dshce: { op: 'edit', ...rest } }
        rows[index] = structuredClone(row)
        if (rows[index].data.source !== undefined) rows[index].data.source = next
        else rows[index].data.message.source = next
        seqs.push(row.seq)
      }
      return {
        seqs,
        verify: (back) => back.length === rows.length && back[0]?.type === 'session',
      }
    })
    return { repaired: seqs.length, synced: outcome.synced }
  }

  /**
   * The shared defensive row-rewrite transaction: flush, decode the artifact,
   * mutate rows in place, atomic write + verification + rollback, live-log
   * sync for every live Session instance, derived-generation bump.
   */
  async commitRowRewrite(agent, mutate) {
    const session = agent.session
    const sessionId = session.id

    const flushed = await this.flushSession(session)
    if (!flushed) this.log('session flush reported failure before the log rewrite')

    // Best-effort cross-plugin write lease: dsh-message-amend takes the same
    // persistence lease around its own artifact rewrites, so when the
    // platform admits it, both plugins' read-modify-write transactions
    // serialize instead of overwriting each other.
    const sp = this.sessionPersistence()
    let lease
    if (sp !== undefined) {
      try { lease = await sp.open(sessionId, 'write') } catch { lease = undefined }
    }
    try {
      const file = findSessionArtifact(sessionId)
      if (file === undefined) {
        throw new EngineFailure('unsupported', 'the session log artifact is unavailable; in-place edits are disabled')
      }
      const before = readFileSync(file)
      const rows = parseArtifactRows(before)
      if (!Array.isArray(rows) || rows.length === 0 || rows[0]?.type !== 'session') {
        throw new EngineFailure('unsupported', 'the session log artifact has an unexpected shape; in-place edits are disabled')
      }
      const result = mutate(rows)
      if (result.seqs.length === 0) return { synced: 0, generations: [] }

      try {
        atomicWriteBytes(file, encodeArtifactRows(rows))
        if (!result.verify(parseArtifactRows(readFileSync(file)))) {
          throw new Error('rewrite verification failed')
        }
      } catch (error) {
        try {
          atomicWriteBytes(file, before)
        } catch (rollbackError) {
          throw new EngineFailure('internal', `rewrite failed and rollback also failed: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`)
        }
        throw new EngineFailure('internal', `rewrite failed and was rolled back: ${error instanceof Error ? error.message : String(error)}`)
      }

      const targets = []
      const store = this.sessionsStore()
      const storeSession = store?.get?.(sessionId)
      if (storeSession !== undefined) targets.push(storeSession)
      if (agent.session !== storeSession) targets.push(agent.session)
      let synced = 0
      for (const seq of result.seqs) {
        const nextEvent = deepFreezeJson(structuredClone(rows[seq + 1]))
        for (const target of targets) synced += syncLiveLog(target, seq, nextEvent)
      }
      const generations = targets.map((target) => bumpDerivedGeneration(target)).filter((value) => value !== undefined)
      return { synced, generations }
    } finally {
      if (lease !== undefined) {
        try { await lease.close() } catch { /* ignore */ }
      }
    }
  }

  failure(error) {
    if (error instanceof EngineFailure) return { ok: false, code: error.code, message: error.message }
    const message = error instanceof Error ? error.message : String(error)
    this.log(`unexpected failure: ${message}`)
    return { ok: false, code: 'internal', message }
  }
}

// ---------------------------------------------------------------------------
// Contract routes
// ---------------------------------------------------------------------------
function contractFailure(code, message) {
  return Response.json({ ok: false, error: { code, message } }, { status: CONTRACT_STATUS[code] ?? 500 })
}

function contractSuccess(value) {
  return Response.json({ ok: true, value })
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readPayload(request) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (contentType !== 'application/json') return { ok: false, response: contractFailure('bad-request', 'content-type must be application/json') }
  let payload
  try {
    payload = await request.json()
  } catch {
    return { ok: false, response: contractFailure('bad-request', 'body is not JSON') }
  }
  if (!isRecord(payload)) return { ok: false, response: contractFailure('bad-request', 'body must be a JSON object') }
  return { ok: true, payload }
}

function createContractHandlers({ engine, agentsOf, logError }) {
  const agentOf = (payload) => {
    const sessionId = payload.sessionId
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      return contractFailure('bad-request', 'sessionId must be a non-empty string')
    }
    const agents = agentsOf()
    if (agents === undefined) {
      logError('the agent registry is unavailable')
      return contractFailure('internal', 'the agent registry is unavailable')
    }
    const agent = agents.get(sessionId)
    if (agent === undefined) {
      return contractFailure('session-not-found', `session ${sessionId} is not attached`)
    }
    if (isSubagentSession(agent.session)) return contractFailure('unsupported', 'subagent sessions are not supported')
    return agent
  }
  const targetSeqOf = async (payload, session) => {
    const seq = payload.seq
    const messageId = payload.messageId
    if (seq !== undefined) {
      if (messageId !== undefined) return contractFailure('bad-request', 'give seq or messageId, not both')
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq)) return contractFailure('bad-request', 'seq must be an integer')
      return seq
    }
    if (typeof messageId !== 'string' || messageId.length === 0) {
      return contractFailure('bad-request', 'either seq or messageId is required')
    }
    const events = await session.readEvents()
    const onSurface = new Set(session.surface.nodes)
    let fallback
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index]
      if (event.type === 'user/message' && event.data.id === messageId) {
        if (onSurface.has(event.seq)) return event.seq
        if (fallback === undefined) fallback = event.seq
      }
    }
    return fallback === undefined
      ? contractFailure('target-missing', `no user message with id ${messageId}`)
      : fallback
  }
  const editTargetSeqOf = async (payload, session) => {
    const seq = payload.seq
    if (seq !== undefined) {
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq)) return contractFailure('bad-request', 'seq must be an integer')
      return seq
    }
    const messageId = payload.messageId
    if (typeof messageId !== 'string' || messageId.length === 0) {
      return contractFailure('bad-request', 'either seq or messageId is required')
    }
    const events = await session.readEvents()
    const onSurface = new Set(session.surface.nodes)
    let fallback
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index]
      const id = event.type === 'user/message' ? event.data.id
        : event.type === 'assistant/message' ? event.data.message.id
        : event.type === 'developer/message' ? event.data.message.id
        : undefined
      if (id !== messageId) continue
      if (onSurface.has(event.seq)) return event.seq
      if (fallback === undefined) fallback = event.seq
    }
    return fallback === undefined
      ? contractFailure('target-missing', `no editable message with id ${messageId}`)
      : fallback
  }
  const health = async () => contractSuccess({ contract: CONTRACT_VERSION })
  const candidates = async (request) => {
    const parsed = await readPayload(request)
    if (!parsed.ok) return parsed.response
    const agent = agentOf(parsed.payload)
    if (agent instanceof Response) return agent
    const events = await agent.session.readEvents()
    return contractSuccess({ candidates: listRewindCandidates(events, agent.session.surface.nodes) })
  }
  const preview = async (request) => {
    const parsed = await readPayload(request)
    if (!parsed.ok) return parsed.response
    const agent = agentOf(parsed.payload)
    if (agent instanceof Response) return agent
    const seq = await targetSeqOf(parsed.payload, agent.session)
    if (seq instanceof Response) return seq
    const result = await engine.preview(agent.session, seq)
    if (!result.ok) return contractFailure(result.code, result.message)
    return contractSuccess(result.value)
  }
  const commit = async (request) => {
    const parsed = await readPayload(request)
    if (!parsed.ok) return parsed.response
    const agent = agentOf(parsed.payload)
    if (agent instanceof Response) return agent
    const seq = await targetSeqOf(parsed.payload, agent.session)
    if (seq instanceof Response) return seq
    const headSeq = parsed.payload.headSeq
    const mode = parsed.payload.mode
    if (typeof headSeq !== 'number' || !Number.isSafeInteger(headSeq)) return contractFailure('bad-request', 'headSeq must be an integer')
    if (mode !== 'conversation' && mode !== 'both') return contractFailure('bad-request', 'mode must be conversation or both')
    const result = await engine.commit(agent, { seq, headSeq, mode })
    if (!result.ok) return contractFailure(result.code, result.message)
    return contractSuccess(result.value)
  }
  const editPreview = async (request) => {
    const parsed = await readPayload(request)
    if (!parsed.ok) return parsed.response
    const agent = agentOf(parsed.payload)
    if (agent instanceof Response) return agent
    const seq = await editTargetSeqOf(parsed.payload, agent.session)
    if (seq instanceof Response) return seq
    const result = await engine.editPreview(agent.session, seq)
    if (!result.ok) return contractFailure(result.code, result.message)
    return contractSuccess({ ...result.value, seq })
  }
  const editCommit = async (request) => {
    const parsed = await readPayload(request)
    if (!parsed.ok) return parsed.response
    const agent = agentOf(parsed.payload)
    if (agent instanceof Response) return agent
    const seq = await editTargetSeqOf(parsed.payload, agent.session)
    if (seq instanceof Response) return seq
    const headSeq = parsed.payload.headSeq
    const text = parsed.payload.text
    const reasoning = parsed.payload.reasoning
    if (typeof headSeq !== 'number' || !Number.isSafeInteger(headSeq)) return contractFailure('bad-request', 'headSeq must be an integer')
    const result = await engine.editCommit(agent, { seq, headSeq, text, reasoning })
    if (!result.ok) return contractFailure(result.code, result.message)
    return contractSuccess(result.value)
  }
  const repair = async (request) => {
    const parsed = await readPayload(request)
    if (!parsed.ok) return parsed.response
    const agent = agentOf(parsed.payload)
    if (agent instanceof Response) return agent
    const result = await engine.repairLegacyEdits(agent).catch((error) => ({ repaired: 0, error: error instanceof Error ? error.message : String(error) }))
    return contractSuccess(result)
  }
  const guard = (handler) => async (request) => {
    try {
      return await handler(request)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logError(`contract route failed: ${message}`)
      return contractFailure('internal', message)
    }
  }
  return {
    health: guard(health),
    candidates: guard(candidates),
    preview: guard(preview),
    commit: guard(commit),
    editPreview: guard(editPreview),
    editCommit: guard(editCommit),
    repair: guard(repair),
  }
}

// ---------------------------------------------------------------------------
// Plugin entry
// ---------------------------------------------------------------------------
export function apply(ctx, config) {
  const lifecycle = new AbortController()
  ctx.effect(() => () => {
    lifecycle.abort()
  }, 'dsh-conversation-editor lifecycle abort')
  // The settings namespace is served automatically (any volatile Config
  // field qualifies); disable the auto-generated page because the client
  // renders its own card with localized labels.
  ctx.inject(['settings'], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), 'dsh-conversation-editor settings page policy')
  })

  const engine = new ConversationEditorEngine({
    log: (message) => ctx.logger.warn(`[dsh-conversation-editor] ${message}`),
    flushSession: async (session) => {
      const sessions = ctx.get('sessions')
      if (sessions === undefined || typeof sessions.flush !== 'function') return false
      return await sessions.flush(session)
    },
    sessionsStore: () => ctx.get('sessions'),
    sessionPersistence: () => {
      const sp = ctx.get('sessionPersistence')
      return sp !== undefined && typeof sp.open === 'function' ? sp : undefined
    },
  })

  // Repair edits written by earlier plugin versions as soon as a Session's
  // agent enters the registry; best-effort and idempotent.
  ctx.on('agent/created', ({ agent }) => {
    const session = agent?.session
    if (session === undefined || isSubagentSession(session)) return
    void engine.repairLegacyEdits(agent).then(
      (result) => {
        if (result.repaired > 0) {
          ctx.logger.info(`[dsh-conversation-editor] repaired ${result.repaired} legacy edit record(s) in session ${session.id}`)
        }
      },
      (error) => {
        ctx.logger.warn(`[dsh-conversation-editor] legacy repair failed for ${session.id}: ${error instanceof Error ? error.message : String(error)}`)
      },
    )
  })

  ctx.inject(['connection'], (scope) => {
    const connection = scope.connection
    if (connection === undefined) return
    const agentsOf = () => scope.get('agents')
    const registerRoute = (path, methods, handler) => {
      try {
        scope.effect(() => connection.fetch.register({
          path,
          methods,
          requestBody: 'buffered',
          fetch: handler,
        }), `dsh-conversation-editor ${path} route`)
      } catch (error) {
        ctx.logger.error(`[dsh-conversation-editor] route registration failed for ${path}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const contract = createContractHandlers({
      engine,
      agentsOf,
      logError: (message) => ctx.logger.error(`[dsh-conversation-editor] ${message}`),
    })
    registerRoute(HEALTH_PATH, ['GET'], contract.health)
    registerRoute(CANDIDATES_PATH, ['POST'], contract.candidates)
    registerRoute(PREVIEW_PATH, ['POST'], contract.preview)
    registerRoute(COMMIT_PATH, ['POST'], contract.commit)
    registerRoute(EDIT_PREVIEW_PATH, ['POST'], contract.editPreview)
    registerRoute(EDIT_COMMIT_PATH, ['POST'], contract.editCommit)
    registerRoute(REPAIR_PATH, ['POST'], contract.repair)
  })
}
