// dsh-conversation-editor — Client half.
//
// - In-place edit of user messages and assistant replies (incl. reasoning),
//   rendered at the original position through a chat-view builder wrapper.
// - In-window rewind to an earlier user message: one host marker event shadows
//   the tail on the model surface; the same wrapper hides the withdrawn rows.
// - When dsh-rewind-plugin is present, our rewind buttons yield to its engine
//   (auto mode) and only the edit buttons remain.
window.__ModuleLoader__.load({
  id: 'dsh-conversation-editor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { SettingsForm, SettingsFormModel } = require('@deepseek-ai/dsh-client-ui-primitives/client')

    const NS = 'dsh-conversation-editor'
    const SOURCE_KIND = 'dsh-conversation-editor'
    const PREVIEW_PATH = '/api/dsh-conversation-editor/v1/preview'
    const COMMIT_PATH = '/api/dsh-conversation-editor/v1/commit'
    const EDIT_PREVIEW_PATH = '/api/dsh-conversation-editor/v1/edit-preview'
    const EDIT_COMMIT_PATH = '/api/dsh-conversation-editor/v1/edit-commit'
    const REPAIR_PATH = '/api/dsh-conversation-editor/v1/repair'

    // ------------------------------------------------------------------ dicts
    const zh = {
      'action.edit': '编辑',
      'action.editAria': '编辑这条消息',
      'action.editAssistantAria': '编辑回复与思考内容',
      'action.rewind': '回退',
      'action.rewindAria': '回退到这里',
      'popover.title': '回退对话',
      'popover.preview': '将撤回该消息及其后的全部内容',
      'mode.conversation': '仅回退对话',
      'mode.conversation.hint': '目标消息及其后内容从上下文与界面撤回，目标原文回填输入框',
      'mode.both': '回退对话和文件',
      'mode.both.unavailable': '文件还原暂不可用（尚未记录检查点）',
      'popover.confirm': '回退',
      'popover.cancel': '取消',
      'edit.title': '编辑消息',
      'edit.assistantTitle': '编辑回复与思考',
      'edit.message': '消息内容',
      'edit.reasoning': '思考内容',
      'edit.reply': '回复内容',
      'edit.save': '保存',
      'edit.saving': '保存中…',
      'edit.cancel': '取消',
      'edit.note': '仅修改这一条，其他消息不受影响',
      'edit.dragHint': '拖动标题栏移动 · 拖右下角调整大小',
      'edit.resizeAria': '调整编辑框大小',
      'notice.rewound': '已回退，目标消息已填回输入框',
      'notice.rewoundPlain': '已回退',
      'notice.edited': '已编辑',
      'notice.derivedMiss': '模型历史探针未确认，刷新页面后生效',
      'notice.repaired': '已修复 {n} 条历史编辑记录，刷新页面后完整生效',
      'assistant.reasoning': '思考',
      'error.bad-request': '请求无效',
      'error.session-not-found': '会话不可用',
      'error.target-missing': '目标消息不可用（可能已被压缩或撤回）',
      'error.head-changed': '会话在操作期间发生了变化，请重试',
      'error.turn-running': '请先停止当前回复',
      'error.commit-in-flight': '已有操作进行中',
      'error.unsupported': '当前会话不支持此操作',
      'error.network': '网络错误',
      'error.internal': '操作失败',
      'settings.engine.label': '回退引擎',
      'settings.engine.hint': '选择回退按钮由谁提供。auto（默认）：安装了 dsh-rewind 时让位给它，否则使用内置引擎；builtin：始终使用内置引擎；dsh-rewind：委托给 dsh-rewind（未安装时回落内置引擎）。',
      'settings.engine.auto': 'auto · 自动选择（推荐）',
      'settings.engine.builtin': 'builtin · 内置引擎',
      'settings.engine.delegate': 'dsh-rewind · 委托模式',
      'settings.unavailable': '设置暂时不可用',
      'settings.readOnly': '当前不可写',
      'settings.saveFailed': '保存失败，请重试',
      'settings.save': '保存',
      'settings.saving': '保存中…',
    }
    const en = {
      'action.edit': 'Edit',
      'action.editAria': 'Edit this message',
      'action.editAssistantAria': 'Edit reply and reasoning',
      'action.rewind': 'Rewind',
      'action.rewindAria': 'Rewind to here',
      'popover.title': 'Rewind conversation',
      'popover.preview': 'This message and everything after it will be withdrawn',
      'mode.conversation': 'Rewind conversation only',
      'mode.conversation.hint': 'The target and later content leave the context and the view; the target text refills the composer',
      'mode.both': 'Rewind conversation and files',
      'mode.both.unavailable': 'File restore unavailable (no checkpoints recorded)',
      'popover.confirm': 'Rewind',
      'popover.cancel': 'Cancel',
      'edit.title': 'Edit message',
      'edit.assistantTitle': 'Edit reply and reasoning',
      'edit.message': 'Message',
      'edit.reasoning': 'Reasoning',
      'edit.reply': 'Reply',
      'edit.save': 'Save',
      'edit.saving': 'Saving…',
      'edit.cancel': 'Cancel',
      'edit.note': 'Only this record changes; every other message stays untouched',
      'edit.dragHint': 'Drag the title bar to move · drag the corner to resize',
      'edit.resizeAria': 'Resize the edit box',
      'notice.rewound': 'Rewound; the target message refilled the composer',
      'notice.rewoundPlain': 'Rewound',
      'notice.edited': 'Edited',
      'notice.derivedMiss': 'Derived-history probe missed; reload the page to apply',
      'notice.repaired': 'Repaired {n} legacy edit records; reload to apply fully',
      'assistant.reasoning': 'Reasoning',
      'error.bad-request': 'Invalid request',
      'error.session-not-found': 'Session unavailable',
      'error.target-missing': 'Target message unavailable (compacted or withdrawn)',
      'error.head-changed': 'The session changed during the operation; try again',
      'error.turn-running': 'Stop the running turn first',
      'error.commit-in-flight': 'Another operation is in progress',
      'error.unsupported': 'This session does not support the operation',
      'error.network': 'Network error',
      'error.internal': 'Operation failed',
      'settings.engine.label': 'Rewind engine',
      'settings.engine.hint': 'Who provides the rewind buttons. auto (default): yield to dsh-rewind when it is installed, otherwise the built-in engine; builtin: always the built-in engine; dsh-rewind: delegate to dsh-rewind (falls back to builtin when absent).',
      'settings.engine.auto': 'auto · Automatic (recommended)',
      'settings.engine.builtin': 'builtin · Built-in engine',
      'settings.engine.delegate': 'dsh-rewind · Delegated',
      'settings.unavailable': 'Settings temporarily unavailable',
      'settings.readOnly': 'Not writable',
      'settings.saveFailed': 'Save failed, please retry',
      'settings.save': 'Save',
      'settings.saving': 'Saving…',
    }
    const DICTS = { zh, en }

    // ------------------------------------------------------------------ icons
    const EditIcon = () => h('svg', {
      viewBox: '0 0 16 16', width: 15, height: 15, 'aria-hidden': true,
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
    }, h('path', { d: 'M2.6 13.4l.9-3.6L11.2 2.1a1.9 1.9 0 0 1 2.7 2.7L6.2 12.5l-3.6.9z' }), h('path', { d: 'M9.7 3.6l2.7 2.7' }))

    const RewindIcon = () => h('svg', {
      viewBox: '0 0 16 16', width: 15, height: 15, 'aria-hidden': true,
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
    }, h('path', { d: 'M2.7 5.2h6.1a3.6 3.6 0 1 1-3.6 3.6' }), h('path', { d: 'M2.7 5.2l2.6-2.6' }), h('path', { d: 'M2.7 5.2l2.6 2.6' }))

    // ------------------------------------------------------------------ styles
    const STYLE = `
.dshce-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(28px + var(--dsh-content-font-delta, 0px));
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  padding: 6px;
  border: none;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
@media (hover: hover) {
  .dshce-action:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-secondary);
  }
}
.dshce-popover, .dshce-dialog {
  position: fixed;
  z-index: 1100;
  box-sizing: border-box;
  width: max-content;
  min-width: min(300px, calc(100vw - 24px));
  max-width: min(320px, calc(100vw - 24px));
  padding: 16px;
  border: 0;
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-3));
  backdrop-filter: var(--dsw-menu-backdrop-filter);
  isolation: isolate;
  box-shadow: var(--dsw-elevation-prominent);
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-primary);
  max-height: calc(100dvh - 24px);
  overflow-y: auto;
}
.dshce-popover-title, .dshce-dialog-title {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  color: var(--dsw-alias-label-primary);
}
.dshce-popover-preview {
  margin: 0 0 10px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshce-option {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  margin: 0 0 8px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
@media (hover: hover) {
  .dshce-option:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.dshce-option:focus-visible { outline: 2px solid var(--dsw-alias-primary, #247bbf); outline-offset: -2px; }
.dshce-option[data-selected='true'] { border-color: var(--dsw-alias-primary, #247bbf); background: var(--dsw-alias-interactive-bg-hover); }
.dshce-option:disabled { opacity: 0.55; cursor: not-allowed; }
.dshce-option-label { color: var(--dsw-alias-label-primary); }
.dshce-option-hint { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
.dshce-note { margin: 4px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
.dshce-actions-row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.dshce-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--dsw-radius-sm, 8px);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.dshce-button-ghost { background: transparent; color: var(--dsw-alias-label-secondary); }
@media (hover: hover) {
  .dshce-button-ghost:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.dshce-button-primary { background: var(--dsw-alias-primary, #247bbf); color: #ffffff; }
@media (hover: hover) {
  .dshce-button-primary:hover { filter: brightness(1.06); }
}
.dshce-button-danger { background: var(--dsw-alias-danger, #d64545); color: #ffffff; }
.dshce-field { display: block; width: 100%; box-sizing: border-box; margin: 0 0 10px; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1, transparent); border-radius: var(--dsw-radius-sm, 8px); background: var(--dsw-alias-bg-layer-2, transparent); color: var(--dsw-alias-label-primary); font: inherit; resize: vertical; }
.dshce-field:focus { outline: 2px solid var(--dsw-alias-primary, #247bbf); outline-offset: -2px; }
.dshce-field-label { display: block; margin: 0 0 4px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.dshce-button:disabled { opacity: 0.55; cursor: not-allowed; }
.dshce-dialog {
  display: flex;
  flex-direction: column;
  padding: 0;
  width: 520px;
  min-width: 0;
  max-width: none;
  max-height: none;
  overflow: hidden;
}
.dshce-dialog-head {
  flex: 0 0 auto;
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 14px 16px 6px;
  cursor: move;
  user-select: none;
  touch-action: none;
}
.dshce-dialog-head .dshce-dialog-title { margin: 0; flex: 0 1 auto; }
.dshce-dialog-hint { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
.dshce-dialog-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; padding: 0 16px; overflow-y: auto; }
.dshce-field-group { flex: 1 1 0; min-height: 68px; display: flex; flex-direction: column; margin: 0 0 8px; }
.dshce-field-group .dshce-field-label { flex: 0 0 auto; }
.dshce-field-group .dshce-field { flex: 1 1 auto; min-height: 48px; margin: 0; resize: none; }
.dshce-dialog .dshce-actions-row { flex: 0 0 auto; padding: 8px 16px 14px; margin-top: 0; }
.dshce-resize-handle {
  position: absolute;
  right: 2px;
  bottom: 2px;
  width: 18px;
  height: 18px;
  cursor: nwse-resize;
  touch-action: none;
  border-radius: 0 0 var(--dsw-radius-lg) 0;
}
.dshce-resize-handle::after {
  content: '';
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 8px;
  height: 8px;
  border-right: 2px solid var(--dsw-alias-label-tertiary);
  border-bottom: 2px solid var(--dsw-alias-label-tertiary);
  border-radius: 0 0 3px 0;
  opacity: 0.75;
}
.dshce-dialog-dragging, .dshce-dialog-dragging * { user-select: none !important; }
.dshce-toast {
  position: fixed;
  left: 50%;
  bottom: 64px;
  transform: translateX(-50%);
  z-index: 1200;
  padding: 8px 14px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-3));
  box-shadow: var(--dsw-elevation-prominent);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
}
.dshce-assistant-edit { margin: 4px 0; padding: 10px 14px; border-radius: var(--dsw-radius-sm, 8px); background: var(--dsw-alias-bg-layer-2, transparent); color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
.dshce-assistant-edit-reasoning-toggle { margin: 0 0 6px; padding: 0; border: none; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 11px; line-height: 16px; cursor: pointer; }
.dshce-assistant-edit-reasoning { margin: 0 0 8px; padding: 8px 10px; border-radius: var(--dsw-radius-sm, 8px); background: var(--dsw-alias-bg-layer-3, transparent); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; white-space: pre-wrap; }
.dshce-assistant-edit-text { margin: 0; white-space: pre-wrap; }
.dshce-settings-section { margin: 0 0 12px; }
.dshce-settings-label { display: block; margin: 0 0 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dshce-settings-select {
  display: block;
  width: 100%;
  box-sizing: border-box;
  padding: 6px 10px;
  border: 1px solid var(--dsw-alias-border-l1, transparent);
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-layer-2, transparent);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
}
.dshce-settings-select:focus { outline: 2px solid var(--dsw-alias-primary, #247bbf); outline-offset: -2px; }
.dshce-settings-hint { margin: 4px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
`
    let styleEl
    // Root client context, captured once in apply(). Declared here so the
    // module never leaks implicit globals under strict evaluation.
    let rootCtx

    // ------------------------------------------------------------------ api
    async function callApi(path, payload) {
      let response
      try {
        response = await fetch(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
      } catch (error) {
        console.error('[dsh-conversation-editor] fetch failed', path, error)
        return { kind: 'error', code: 'network', message: 'network error' }
      }
      let data
      try {
        data = await response.json()
      } catch {
        let body = ''
        try { body = await response.text() } catch { /* ignore */ }
        console.error('[dsh-conversation-editor] non-JSON response', path, response.status, body.slice(0, 400))
        return {
          kind: 'error',
          code: 'internal',
          message: `unexpected response ${response.status} (${(body.slice(0, 80) || 'empty').replace(/\s+/g, ' ')})`,
        }
      }
      if (data.ok === true) return { kind: 'success', value: data.value }
      console.error('[dsh-conversation-editor] contract error', path, data.error?.code, data.error?.message)
      return { kind: 'error', code: data.error?.code ?? 'internal', message: data.error?.message ?? 'internal error' }
    }

    // ------------------------------------------------------------------ toast
    let toastTimer
    function toastRaw(text) {
      document.querySelector('.dshce-toast')?.remove()
      const el = document.createElement('div')
      el.className = 'dshce-toast'
      el.textContent = text
      document.body.appendChild(el)
      clearTimeout(toastTimer)
      toastTimer = setTimeout(() => { el.remove() }, 3200)
    }
    function toast(t, key) {
      toastRaw(t(key))
    }
    function failureToast(t, result) {
      const key = `error.${result.code}`
      const localized = t(key)
      if (localized === key) {
        toastRaw(`${result.code}: ${result.message}`)
        return
      }
      if (result.code === 'internal' || result.code === 'network') {
        toastRaw(`${localized}（${result.message}）`)
        return
      }
      toastRaw(localized)
    }

    // ------------------------------------------------------------------ popover
    let popoverState = null
    function closePopover() {
      if (popoverState === null) return
      document.removeEventListener('mousedown', popoverState.onDocDown, true)
      document.removeEventListener('keydown', popoverState.onKeyDown, true)
      popoverState.el.remove()
      popoverState = null
    }
    function placePopover(el, anchor) {
      const rect = anchor.getBoundingClientRect()
      const width = el.offsetWidth
      const height = el.offsetHeight
      let left = rect.left
      let top = rect.bottom + 6
      if (top + height > window.innerHeight - 12) top = Math.max(12, rect.top - height - 6)
      if (left + width > window.innerWidth - 12) left = Math.max(12, window.innerWidth - width - 12)
      el.style.left = `${Math.round(left)}px`
      el.style.top = `${Math.round(top)}px`
    }
    function openPopover({ sessionId, target, previewText, anchor, t, onRewind }) {
      closePopover()
      const el = document.createElement('div')
      el.className = 'dshce-popover'
      el.setAttribute('role', 'dialog')
      el.setAttribute('aria-label', t('popover.title'))

      const title = document.createElement('p')
      title.className = 'dshce-popover-title'
      title.textContent = t('popover.title')
      el.appendChild(title)

      const preview = document.createElement('div')
      preview.className = 'dshce-popover-preview'
      preview.textContent = previewText === '' ? t('popover.preview') : `"${previewText}"`
      preview.title = previewText
      el.appendChild(preview)

      const conversationOption = document.createElement('button')
      conversationOption.type = 'button'
      conversationOption.className = 'dshce-option'
      conversationOption.dataset.selected = 'true'
      const convLabel = document.createElement('span')
      convLabel.className = 'dshce-option-label'
      convLabel.textContent = t('mode.conversation')
      const convHint = document.createElement('span')
      convHint.className = 'dshce-option-hint'
      convHint.textContent = t('mode.conversation.hint')
      conversationOption.append(convLabel, convHint)
      el.appendChild(conversationOption)

      const bothOption = document.createElement('button')
      bothOption.type = 'button'
      bothOption.className = 'dshce-option'
      bothOption.disabled = true
      const bothLabel = document.createElement('span')
      bothLabel.className = 'dshce-option-label'
      bothLabel.textContent = t('mode.both')
      const bothHint = document.createElement('span')
      bothHint.className = 'dshce-option-hint'
      bothHint.textContent = t('mode.both.unavailable')
      bothOption.append(bothLabel, bothHint)
      el.appendChild(bothOption)

      const actions = document.createElement('div')
      actions.className = 'dshce-actions-row'
      const cancel = document.createElement('button')
      cancel.type = 'button'
      cancel.className = 'dshce-button dshce-button-ghost'
      cancel.textContent = t('popover.cancel')
      const confirm = document.createElement('button')
      confirm.type = 'button'
      confirm.className = 'dshce-button dshce-button-danger'
      confirm.textContent = t('popover.confirm')
      actions.append(cancel, confirm)
      el.appendChild(actions)

      document.body.appendChild(el)
      placePopover(el, anchor)

      const onDocDown = (event) => {
        if (el.contains(event.target) || anchor.contains(event.target)) return
        closePopover()
      }
      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          closePopover()
          anchor.focus()
        }
      }
      cancel.addEventListener('click', () => { closePopover(); anchor.focus() })
      confirm.addEventListener('click', () => {
        const mode = 'conversation'
        closePopover()
        onRewind(mode)
      })
      conversationOption.addEventListener('click', () => { confirm.click() })
      document.addEventListener('mousedown', onDocDown, true)
      document.addEventListener('keydown', onKeyDown, true)
      popoverState = { el, onDocDown, onKeyDown }
      confirm.focus()
    }

    // ------------------------------------------------------------------ edit dialog
    // The edit dialog is free-floating: drag its title bar to move, drag the
    // bottom-right grip to resize. The last rectangle is remembered in
    // localStorage and always clamped into the viewport.
    const DIALOG_RECT_KEY = 'dshce.dialog.rect.v1'
    const DIALOG_MARGIN = 8
    const DIALOG_MIN_WIDTH = 300
    const DIALOG_MIN_HEIGHT = 280
    const DIALOG_DEFAULT_WIDTH = 520
    const DIALOG_DEFAULT_HEIGHT = 460

    function clampDialogValue(value, min, max) {
      return Math.min(Math.max(value, min), Math.max(min, max))
    }
    function fitDialogRect(rect, viewport) {
      const maxWidth = Math.max(160, viewport.width - DIALOG_MARGIN * 2)
      const maxHeight = Math.max(120, viewport.height - DIALOG_MARGIN * 2)
      const width = clampDialogValue(rect.width, Math.min(DIALOG_MIN_WIDTH, maxWidth), maxWidth)
      const height = clampDialogValue(rect.height, Math.min(DIALOG_MIN_HEIGHT, maxHeight), maxHeight)
      const left = clampDialogValue(rect.left, DIALOG_MARGIN, viewport.width - width - DIALOG_MARGIN)
      const top = clampDialogValue(rect.top, DIALOG_MARGIN, viewport.height - height - DIALOG_MARGIN)
      return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) }
    }
    function defaultDialogRect(viewport) {
      const width = Math.min(DIALOG_DEFAULT_WIDTH, Math.max(240, viewport.width - DIALOG_MARGIN * 2))
      const height = Math.min(DIALOG_DEFAULT_HEIGHT, Math.max(200, viewport.height - DIALOG_MARGIN * 2))
      return fitDialogRect({
        left: (viewport.width - width) / 2,
        top: Math.max(DIALOG_MARGIN, (viewport.height - height) / 2),
        width,
        height,
      }, viewport)
    }
    function loadDialogRect() {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(DIALOG_RECT_KEY) ?? 'null')
        if (parsed === null || typeof parsed !== 'object') return undefined
        const { left, top, width, height } = parsed
        if (![left, top, width, height].every((value) => typeof value === 'number' && Number.isFinite(value))) return undefined
        return { left, top, width, height }
      } catch {
        return undefined
      }
    }
    function saveDialogRect(rect) {
      try { window.localStorage.setItem(DIALOG_RECT_KEY, JSON.stringify(rect)) } catch { /* ignore */ }
    }
    let dialogState = null
    function closeDialog() {
      if (dialogState === null) return
      document.removeEventListener('mousedown', dialogState.onDocDown, true)
      document.removeEventListener('keydown', dialogState.onKeyDown, true)
      dialogState.onWindowResize?.()
      dialogState.onClose?.()
      document.body.classList.remove('dshce-dialog-dragging')
      dialogState.el.remove()
      dialogState = null
    }
    function openEditDialog({ seq, headSeq, kind, text, reasoning, t, onSave }) {
      closeDialog()
      const el = document.createElement('div')
      el.className = 'dshce-dialog'
      el.setAttribute('role', 'dialog')
      el.setAttribute('aria-modal', 'true')
      el.setAttribute('aria-label', kind === 'assistant' ? t('edit.assistantTitle') : t('edit.title'))

      // Title bar: the drag handle.
      const head = document.createElement('div')
      head.className = 'dshce-dialog-head'
      const title = document.createElement('p')
      title.className = 'dshce-dialog-title'
      title.textContent = kind === 'assistant' ? t('edit.assistantTitle') : t('edit.title')
      const dragHint = document.createElement('p')
      dragHint.className = 'dshce-dialog-hint'
      dragHint.textContent = t('edit.dragHint')
      head.append(title, dragHint)
      el.appendChild(head)

      const body = document.createElement('div')
      body.className = 'dshce-dialog-body'
      const note = document.createElement('p')
      note.className = 'dshce-note'
      note.textContent = t('edit.note')
      body.appendChild(note)

      const makeField = (labelText, value) => {
        const group = document.createElement('div')
        group.className = 'dshce-field-group'
        const label = document.createElement('label')
        label.className = 'dshce-field-label'
        label.textContent = labelText
        const field = document.createElement('textarea')
        field.className = 'dshce-field'
        field.value = value
        group.append(label, field)
        body.appendChild(group)
        return field
      }

      let reasoningField
      if (kind === 'assistant') reasoningField = makeField(t('edit.reasoning'), reasoning)
      const textField = makeField(kind === 'assistant' ? t('edit.reply') : t('edit.message'), text)
      el.appendChild(body)

      const actions = document.createElement('div')
      actions.className = 'dshce-actions-row'
      const cancel = document.createElement('button')
      cancel.type = 'button'
      cancel.className = 'dshce-button dshce-button-ghost'
      cancel.textContent = t('edit.cancel')
      const save = document.createElement('button')
      save.type = 'button'
      save.className = 'dshce-button dshce-button-primary'
      save.textContent = t('edit.save')
      actions.append(cancel, save)
      el.appendChild(actions)

      const grip = document.createElement('div')
      grip.className = 'dshce-resize-handle'
      grip.setAttribute('aria-hidden', 'true')
      grip.title = t('edit.resizeAria')
      el.appendChild(grip)

      document.body.appendChild(el)

      const viewport = () => ({ width: window.innerWidth, height: window.innerHeight })
      let rect = fitDialogRect(loadDialogRect() ?? defaultDialogRect(viewport()), viewport())
      const applyRect = () => {
        el.style.left = `${rect.left}px`
        el.style.top = `${rect.top}px`
        el.style.width = `${rect.width}px`
        el.style.height = `${rect.height}px`
      }
      applyRect()
      const onWindowResize = () => { rect = fitDialogRect(rect, viewport()); applyRect() }
      window.addEventListener('resize', onWindowResize)

      // Drag (title bar) and resize (bottom-right grip) share one pointer
      // session. Move/up listeners live on the window for the session so the
      // gesture keeps tracking even when the pointer leaves the small grip.
      let drag = null
      const stopDragListeners = () => {
        window.removeEventListener('pointermove', onPointerMove, true)
        window.removeEventListener('pointerup', endPointerDrag, true)
        window.removeEventListener('pointercancel', endPointerDrag, true)
        document.body.classList.remove('dshce-dialog-dragging')
      }
      const beginPointerDrag = (event, mode) => {
        if (event.button !== 0) return
        event.preventDefault()
        drag = { mode, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, rect: { ...rect } }
        window.addEventListener('pointermove', onPointerMove, true)
        window.addEventListener('pointerup', endPointerDrag, true)
        window.addEventListener('pointercancel', endPointerDrag, true)
        document.body.classList.add('dshce-dialog-dragging')
      }
      const onPointerMove = (event) => {
        if (drag === null || event.pointerId !== drag.pointerId) return
        const dx = event.clientX - drag.startX
        const dy = event.clientY - drag.startY
        const next = drag.mode === 'move'
          ? { ...rect, left: drag.rect.left + dx, top: drag.rect.top + dy }
          : { ...rect, width: drag.rect.width + dx, height: drag.rect.height + dy }
        rect = fitDialogRect(next, viewport())
        applyRect()
      }
      const endPointerDrag = (event) => {
        if (drag === null || event.pointerId !== drag.pointerId) return
        drag = null
        stopDragListeners()
        saveDialogRect(rect)
      }
      const onHeadPointerDown = (event) => beginPointerDrag(event, 'move')
      const onGripPointerDown = (event) => beginPointerDrag(event, 'resize')
      const onHeadDblClick = () => {
        try { window.localStorage.removeItem(DIALOG_RECT_KEY) } catch { /* ignore */ }
        rect = defaultDialogRect(viewport())
        applyRect()
      }
      head.addEventListener('pointerdown', onHeadPointerDown)
      head.addEventListener('dblclick', onHeadDblClick)
      grip.addEventListener('pointerdown', onGripPointerDown)

      // Saving keeps the dialog open until the host acknowledges the commit,
      // so a failed save never discards the user's draft.
      let saving = false
      const setBusy = (busy) => {
        saving = busy
        save.disabled = busy
        cancel.disabled = busy
        save.textContent = busy ? t('edit.saving') : t('edit.save')
      }
      const submit = async () => {
        if (saving) return
        const nextText = textField.value
        const nextReasoning = reasoningField === undefined ? '' : reasoningField.value
        setBusy(true)
        let ok = false
        try {
          ok = (await onSave({ text: nextText, reasoning: nextReasoning })) === true
        } catch (error) {
          console.error('[dsh-conversation-editor] save failed', error)
        }
        if (ok) {
          closeDialog()
          return
        }
        if (dialogState?.el === el) setBusy(false)
      }

      const onDocDown = (event) => {
        if (el.contains(event.target) || saving) return
        closeDialog()
      }
      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          if (saving) return
          event.stopPropagation()
          closeDialog()
        }
      }
      const onDialogKeyDown = (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          void submit()
          return
        }
        if (event.key === 'Tab') {
          const focusables = [...el.querySelectorAll('button:not(:disabled), textarea')]
          if (focusables.length === 0) return
          const first = focusables[0]
          const last = focusables[focusables.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        }
      }

      cancel.addEventListener('click', () => { closeDialog() })
      save.addEventListener('click', () => { void submit() })
      el.addEventListener('keydown', onDialogKeyDown)
      document.addEventListener('mousedown', onDocDown, true)
      document.addEventListener('keydown', onKeyDown, true)
      dialogState = {
        el,
        onDocDown,
        onKeyDown,
        onWindowResize: () => window.removeEventListener('resize', onWindowResize),
        onClose: stopDragListeners,
      }
      if (reasoningField !== undefined && reasoning !== '') reasoningField.focus()
      else textField.focus()
    }

    // ------------------------------------------------------------------ composer refill
    function composerFacade(ctx, sessionId) {
      const conversation = ctx.get('conversation')
      const input = conversation?.input
      const scope = ctx.sessions.scope?.(sessionId)
      if (input === undefined || scope === undefined) return undefined
      return {
        setDraft: (draft) => { input.for(scope).setDraft(draft) },
        focus: () => {
          try { input.for(scope).focus() } catch { /* session teardown */ }
        },
      }
    }
    function domComposer(sessionId) {
      const roots = document.querySelectorAll('[data-conversation-session]')
      for (const root of roots) {
        if (root.getAttribute('data-conversation-session') !== sessionId) continue
        return root.querySelector('[data-composer-input]')
      }
      return null
    }
    function setComposerText(ctx, sessionId, text) {
      try {
        const facade = composerFacade(ctx, sessionId)
        if (facade !== undefined) {
          facade.setDraft(text)
          facade.focus()
          return true
        }
      } catch { /* fall through to the DOM path */ }
      const el = domComposer(sessionId)
      if (el === null) return false
      el.focus()
      el.textContent = text
      const selection = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      selection?.removeAllRanges()
      selection?.addRange(range)
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: null }))
      return true
    }

    // ------------------------------------------------------------------ image refill
    // The withdrawn target's image blocks refill the composer as attachments,
    // mirroring dsh-rewind's proven recipe.
    const IMAGE_MEDIA_EXTENSION = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
    }
    function imageRefsOf(blocks) {
      const images = []
      for (const block of blocks ?? []) {
        if (block.type !== 'image') continue
        const attachment = block.attachment
        if (typeof attachment?.attachmentId !== 'string' || typeof attachment?.mediaType !== 'string') continue
        images.push({
          attachmentId: attachment.attachmentId,
          mediaType: attachment.mediaType,
          ...(typeof attachment.bytes === 'number' ? { bytes: attachment.bytes } : {}),
          ...(typeof attachment.width === 'number' ? { width: attachment.width } : {}),
          ...(typeof attachment.height === 'number' ? { height: attachment.height } : {}),
          ...(typeof attachment.name === 'string' ? { name: attachment.name } : {}),
        })
      }
      return images
    }
    async function restoreImages(ctx, sessionId, refs) {
      const session = ctx.sessions.binding?.(sessionId)?.session
      const conversation = ctx.get('conversation')
      const scope = ctx.sessions.scope?.(sessionId)
      if (session === undefined || conversation?.input === undefined
        || typeof conversation.createDrafts !== 'function' || scope === undefined) return false
      const files = []
      for (const [index, ref] of refs.entries()) {
        const extension = IMAGE_MEDIA_EXTENSION[ref.mediaType]
        if (extension === undefined) continue
        if (typeof ref.bytes !== 'number' || typeof ref.width !== 'number' || typeof ref.height !== 'number') continue
        try {
          const result = await session.readAttachment({
            attachmentId: ref.attachmentId,
            mediaType: ref.mediaType,
            bytes: ref.bytes,
            width: ref.width,
            height: ref.height,
            ...(ref.name === undefined ? {} : { name: ref.name }),
          })
          if (!result.ok) throw result.error
          files.push(new File([result.value.data], ref.name ?? `image-${index + 1}.${extension}`, { type: ref.mediaType }))
        } catch { /* skip this image */ }
      }
      if (files.length === 0) return false
      try {
        const drafts = conversation.createDrafts(sessionId, files, session.getSnapshot().subagent === null)
        const admitted = conversation.input.for(scope).addAttachments(drafts.map((draft) => draft.id))
        if (!admitted) conversation.releaseDraftAttachments?.(drafts)
        return admitted
      } catch {
        return false
      }
    }

    // ------------------------------------------------------------------ flows
    async function runRewind(ctx, sessionId, target, t) {
      const preview = await callApi(PREVIEW_PATH, { sessionId, messageId: target })
      if (preview.kind !== 'success') {
        failureToast(t, preview)
        return
      }
      const { headSeq, withdraw } = preview.value
      const commit = await callApi(COMMIT_PATH, { sessionId, messageId: target, headSeq, mode: 'conversation' })
      if (commit.kind !== 'success') {
        failureToast(t, commit)
        return
      }
      // The success notice claims the refill only when the composer actually
      // took the withdrawn text.
      const text = typeof withdraw?.text === 'string' ? withdraw.text : ''
      const filled = text !== '' && setComposerText(ctx, sessionId, text)
      const images = imageRefsOf(withdraw?.attachments)
      const imagesRestored = images.length > 0 && await restoreImages(ctx, sessionId, images)
      toast(t, filled || imagesRestored ? 'notice.rewound' : 'notice.rewoundPlain')
    }

    async function openEditFor(ctx, sessionId, messageId, t) {
      const preview = await callApi(EDIT_PREVIEW_PATH, { sessionId, messageId })
      if (preview.kind !== 'success') {
        failureToast(t, preview)
        return
      }
      const { seq, headSeq, kind, text, reasoning } = preview.value
      openEditDialog({
        seq,
        headSeq,
        kind,
        text,
        reasoning,
        t,
        onSave: async ({ text: nextText, reasoning: nextReasoning }) => {
          const commit = await callApi(EDIT_COMMIT_PATH, {
            sessionId, seq, headSeq, text: nextText, reasoning: nextReasoning,
          })
          if (commit.kind !== 'success') {
            failureToast(t, commit)
            return false
          }
          const value = commit.value
          if (value?.mode === 'rewrite' && Number.isInteger(value.seq)) {
            localAssistantEdits.set(localEditKey(value.seq, value.turn, value.step), {
              seq: value.seq,
              turn: value.turn,
              step: value.step,
              reply: typeof value.reply === 'string' ? value.reply : nextText,
              reasoning: typeof value.reasoning === 'string' ? value.reasoning : nextReasoning,
            })
            nudgeRebuild()
          }
          if (value?.mode === 'rewrite') {
            toast(t, 'notice.edited')
          } else if (value?.diag?.derived === false) {
            toastRaw(`${t('notice.edited')}（${t('notice.derivedMiss')}）`)
          } else {
            toast(t, 'notice.edited')
          }
          return true
        },
      })
    }

    // ------------------------------------------------------------------ buttons
    function ActionButton({ icon, label, onClick }) {
      return h('button', {
        type: 'button',
        className: 'dshce-action',
        'aria-label': label,
        title: label,
        onClick: (event) => {
          event.stopPropagation()
          event.preventDefault()
          onClick(event.currentTarget)
        },
      }, icon === 'edit' ? h(EditIcon) : h(RewindIcon))
    }

    // The synced Host config reaches the client apply as its second argument
    // (top-level volatile fields only, secrets stripped). rewindEngine picks
    // who owns the rewind surface:
    //   auto (default) / dsh-rewind: yield to dsh-rewind when it is present
    //   builtin: always keep our own buttons
    function engineOf(config) {
      try {
        const value = config?.rewindEngine?.get?.()
        return value === 'builtin' || value === 'dsh-rewind' ? value : 'auto'
      } catch {
        return 'auto'
      }
    }

    function makeActions(ctx, t, { withRewind, editLabelKey = 'action.editAria', config }) {
      const repairedSessions = new Set()
      return function Actions(props) {
        const { sessionId, messageId } = props
        const [engine, setEngine] = React.useState(() => engineOf(config))
        React.useEffect(() => {
          let off
          try { off = config?.rewindEngine?.subscribe?.(() => setEngine(engineOf(config))) } catch { /* ignore */ }
          return () => {
            try { off?.() } catch { /* ignore */ }
          }
        }, [])
        // One-time lazy repair for this page's session: rewrites legacy-format
        // edit records (from earlier plugin versions) so dsh-rewind boundaries
        // and our own rows keep recognizing them.
        React.useEffect(() => {
          if (sessionId === undefined || repairedSessions.has(sessionId)) return
          repairedSessions.add(sessionId)
          void callApi(REPAIR_PATH, { sessionId }).then((result) => {
            if (result.kind === 'success' && Number.isInteger(result.value?.repaired) && result.value.repaired > 0) {
              nudgeRebuild()
              toastRaw(t('notice.repaired').replace('{n}', String(result.value.repaired)))
            }
          })
        }, [sessionId])
        // Dynamic check: dsh-rewind may provide its service after our apply.
        const dshRewindPresent = rootCtx?.get('dshRewind') !== undefined
        const showRewind = engine === 'builtin' || !dshRewindPresent
        return h(React.Fragment, null,
          h(ActionButton, {
            icon: 'edit',
            label: t(editLabelKey),
            onClick: () => { void openEditFor(ctx, sessionId, messageId, t) },
          }),
          // The rewind boundary must be a human user message: only the
          // user-actions seat renders the rewind button.
          withRewind && showRewind
            ? h(ActionButton, {
              icon: 'rewind',
              label: t('action.rewindAria'),
              onClick: (anchor) => {
                try {
                  openPopover({
                    sessionId,
                    target: messageId,
                    previewText: '',
                    anchor,
                    t,
                    onRewind: () => { void runRewind(ctx, sessionId, messageId, t) },
                  })
                } catch (error) {
                  console.error('[dsh-conversation-editor] rewind popover failed', error)
                  toastRaw(`${t('error.internal')}（${error instanceof Error ? error.message : String(error)}）`)
                }
              },
            })
            : null,
        )
      }
    }

    // ------------------------------------------------------------------ node definitions
    function markerDefinition() {
      return {
        kind: 'dshce-rewind-marker',
        target: 'chat',
        match: {
          // Rewind markers travel as user/message replacement events with
          // empty content (the same shape dsh-rewind uses; v4 format forbids
          // developer/message markers outside an open turn/step). The built-in
          // user Definition renders only append-origin events, so no claim is
          // needed to keep the marker row hidden.
          'user/message': (event) => {
            const source = event.data?.source
            if (source?.dshce?.op !== 'rewind') return null
            const surfaceOp = event.surfaceOp
            if (!(typeof surfaceOp === 'object' && surfaceOp !== null && surfaceOp.op === 'replace')) return null
            // The cut span comes from the shadowed seqs, exactly like the
            // proven dsh-rewind marker: surfaceOp may differ in shape on the
            // client wire, while sourceEventSeqs always travels verbatim.
            const sources = event.sourceEventSeqs
            if (!Array.isArray(sources) || sources.length === 0) return null
            return { id: `rewind:${event.seq}`, role: 'start' }
          },
        },
        start: (_context, match) => {
          const event = match.event
          const sources = event.sourceEventSeqs
          const surfaceOp = event.surfaceOp
          const target = Array.isArray(sources) && sources.length > 0
            ? sources[0]
            : typeof surfaceOp === 'object' && surfaceOp !== null
              ? surfaceOp.startSeq
              : event.seq
          return { target, marker: event.seq }
        },
        buildViewNode: (context) => {
          const match = context.start
          if (match === undefined) return null
          const event = match.event
          return {
            key: context.key,
            kind: 'context',
            id: context.id,
            target: 'chat',
            anchorSeq: event.seq,
            location: { kind: 'session' },
            visibility: 'hidden',
            data: {
              seq: event.seq,
              time: event.time,
              content: [{ type: 'text', text: '' }],
              source: event.data.source,
              producer: { role: 'inject', label: NS },
              form: null,
              dshceRewind: context.state,
            },
          }
        },
      }
    }

    function editUserDefinition() {
      return {
        kind: 'dshce-edit-user',
        target: 'chat',
        match: {
          'user/message': (event) => {
            const source = event.data?.source
            if (source?.dshce?.op !== 'edit') return null
            // Assistant corrections (append-mode assistant edits) carry the
            // edited reply in dshce.reply; user edits never do.
            if (typeof source.dshce.reply === 'string') return null
            return { id: `edit:${event.seq}`, role: 'start' }
          },
        },
        start: (_context, match) => {
          const event = match.event
          const source = event.data.source
          return {
            editedSeq: source.dshce.editedSeq,
            editedTime: source.dshce.editedTime,
            editedMessageId: source.dshce.editedMessageId,
            content: event.data.content,
            source: event.data.source,
          }
        },
        buildViewNode: (context) => {
          const state = context.state
          if (state === undefined) return null
          const match = context.start
          return {
            key: context.key,
            kind: 'user',
            id: context.id,
            target: 'chat',
            anchorSeq: state.editedSeq,
            location: match?.location ?? { kind: 'unresolved' },
            visibility: 'visible',
            // Fallback position; the wrapper inherits the original's groupTree.
            groupTree: 'input',
            data: {
              kind: 'user',
              messageId: state.editedMessageId,
              seq: state.editedSeq,
              time: state.editedTime,
              content: state.content,
              source: state.source,
              // Durable position of the replacement event: rewind cuts span
              // [replacementSeq..marker], so the cut check must use this, not
              // the original anchor, to withdraw an edited message.
              dshceSeq: match?.event?.seq ?? state.editedSeq,
            },
          }
        },
      }
    }

    // Native-looking assistant data for synthetic / definition-produced edit
    // rows: the built-in assistant-step renderer draws blocks (reasoning in the
    // foldable process disclosure, reply as markdown) exactly like a real reply.
    function nativeAssistantData({ turn, step, time, reply, reasoning, finalNode, editedSeq }) {
      const blocks = []
      if (reasoning !== '') blocks.push({ kind: 'reasoning', text: reasoning })
      if (reply !== '') blocks.push({ kind: 'text', text: reply })
      return {
        status: 'completed',
        turn,
        step,
        blocks,
        time,
        ...(finalNode === undefined ? {} : { finalNode: { ...finalNode, blocks } }),
        dshceEdit: true,
        editedSeq,
      }
    }
    function editAssistantDefinition() {
      return {
        kind: 'dshce-edit-assistant',
        target: 'chat',
        match: {
          // Append-mode assistant edits ride a user/message correction
          // (v4 forbids developer/message outside an open turn/step); the
          // built-in user Definition renders only append-origin events, so
          // the correction row is ours alone.
          'user/message': (event) => {
            const source = event.data?.source
            if (source?.dshce?.op !== 'edit' || typeof source.dshce.reply !== 'string') return null
            return { id: `edit-assistant:${event.seq}`, role: 'start' }
          },
        },
        start: (_context, match) => {
          const event = match.event
          const source = event.data.source
          const surfaceOp = event.surfaceOp
          return {
            seq: event.seq,
            time: event.time,
            turn: typeof source.dshce?.turn === 'number' ? source.dshce.turn : 0,
            step: typeof source.dshce?.step === 'number' ? source.dshce.step : 0,
            editedSeq: typeof surfaceOp === 'object' && surfaceOp !== null ? surfaceOp.startSeq : event.seq,
            sourceEditedMessageId: typeof source.dshce?.editedMessageId === 'string' ? source.dshce.editedMessageId : '',
            reply: typeof source.dshce?.reply === 'string' ? source.dshce.reply : '',
            reasoning: typeof source.dshce?.reasoning === 'string' ? source.dshce.reasoning : '',
          }
        },
        buildViewNode: (context) => {
          const state = context.state
          if (state === undefined) return null
          const messageId = state.sourceEditedMessageId
          const data = nativeAssistantData({
            turn: state.turn,
            step: state.step,
            time: state.time,
            reply: state.reply,
            reasoning: state.reasoning,
            finalNode: {
              seq: state.editedSeq,
              time: state.time,
              messageId,
              blocks: [],
            },
            editedSeq: state.editedSeq,
          })
          // Durable seq of the correction event: the wrapper's latest-wins
          // logic uses it to hide superseded edit rows at the same position.
          data.dshceSeq = state.seq
          return {
            key: context.key,
            kind: 'assistant-step',
            id: context.id,
            target: 'chat',
            anchorSeq: state.editedSeq,
            location: context.start?.location ?? { kind: 'unresolved' },
            visibility: 'visible',
            data,
          }
        },
      }
    }

    // Local (per-page) presentation of rewrite-mode assistant edits: the host
    // rewrites the committed log, so no durable edit event reaches the page.
    // The wrapper hides the original node and injects a synthetic row from
    // this store; after a reload the rewritten log renders natively.
    const localAssistantEdits = new Map()
    function localEditKey(seq, turn, step) {
      return `${seq}:${turn}:${step}`
    }

    function nudgeRebuild() {
      try {
        const registry = rootCtx?.get('uiConversation')?.events
        if (registry === undefined) return
        const definition = { kind: `dshce-nudge-${Date.now()}`, match: { 'user/message': () => null } }
        const dispose = registry.register(definition)
        queueMicrotask(() => {
          try { dispose() } catch { /* ignore */ }
        })
      } catch { /* ignore */ }
    }

    // ------------------------------------------------------------------ visibility wrapper
    function hiddenNode(node) {
      return node.visibility === 'hidden' ? node : { ...node, visibility: 'hidden' }
    }

    class VisibilityWrapper {
      constructor(inner) {
        this.inner = inner
        this.index = new Map()
        this.cuts = []
        this.edits = new Map()
        this.latestEditSeq = new Map()
        this.byTurn = new Map()
        this.turnProcess = new Map()
        this.localEdits = new Map()
        this.signature = ''
      }
      get empty() { return this.inner.empty }
      replace(input) {
        this.index.clear()
        for (const node of input.nodes) this.index.set(node.key, node)
        this.rebuild(input.nodes)
        const nodes = input.nodes.map((node) => this.transform(node))
        this.appendLocalNodes(nodes)
        return this.inner.replace({ ...input, nodes })
      }
      apply(input) {
        for (const node of input.upserts) this.index.set(node.key, node)
        const derived = this.scan([...this.index.values()])
        const next = this.signatureOf(derived.cuts, derived.edits, derived.local, derived.latestEditSeq)
        if (next !== this.signature) {
          this.adopt(derived, next)
          const nodes = [...this.index.values()].map((node) => this.transform(node))
          this.appendLocalNodes(nodes)
          return this.inner.replace({ nodes, timeline: input.timeline, changedTurns: input.changedTurns })
        }
        const upserts = []
        for (const node of input.upserts) {
          const transformed = this.transform(node)
          if (transformed !== node) this.index.set(node.key, transformed)
          upserts.push(transformed)
        }
        return this.inner.apply({ ...input, upserts })
      }
      groupInput() { return this.inner.groupInput?.() }
      publish() { this.inner.publish?.() }
      appendLocalNodes(nodes) {
        for (const entry of this.localEdits.values()) {
          if (nodes.some((node) => node.data?.dshceEdit === true && node.anchorSeq === entry.seq)) continue
          const original = entry.original
          const sourceData = original?.data
          const synthetic = {
            key: `dshce-local-edit:${entry.seq}`,
            kind: 'assistant-step',
            id: `local-edit:${entry.seq}`,
            target: 'chat',
            anchorSeq: entry.seq,
            location: original?.location ?? { kind: 'unresolved' },
            visibility: 'visible',
            data: nativeAssistantData({
              turn: entry.turn,
              step: entry.step,
              time: sourceData?.time ?? Date.now(),
              reply: entry.reply,
              reasoning: entry.reasoning,
              finalNode: sourceData?.finalNode,
              editedSeq: entry.seq,
            }),
          }
          // The synthetic row must pass the same pipeline as definition-built
          // rows — in particular the rewind cut check — or it would survive a
          // rewind and keep the edited reply visible.
          nodes.push(this.transform(synthetic))
        }
      }
      /** Scan a complete node set into the wrapper's derived state. */
      scan(nodes) {
        const cuts = []
        const edited = new Set()
        const latestEditSeq = new Map()
        const byTurn = new Map()
        const turnProcess = new Map()
        const originals = new Map()
        const assistantSteps = new Map()
        for (const node of nodes) {
          const data = node.data
          if (data?.dshceRewind !== undefined) {
            cuts.push({ target: data.dshceRewind.target, marker: data.dshceRewind.marker })
          }
          if (data?.source?.dshce?.op === 'edit' && typeof data.source.dshce.editedSeq === 'number') {
            edited.add(data.source.dshce.editedSeq)
          }
          if (data?.dshceEdit === true && Number.isInteger(data.editedSeq)) {
            edited.add(data.editedSeq)
          }
          if (data?.source?.dshce?.op === 'edit' || data?.dshceEdit === true) {
            const own = data?.dshceSeq ?? node.anchorSeq
            const previous = latestEditSeq.get(node.anchorSeq)
            if (previous === undefined || own > previous) latestEditSeq.set(node.anchorSeq, own)
          }
          const turn = node.location?.turn?.turn
          if (typeof turn === 'number') {
            const members = byTurn.get(turn) ?? new Map()
            members.set(node.key, node)
            byTurn.set(turn, members)
            if (node.kind === 'turn-process') turnProcess.set(turn, node.key)
          }
          // Index original rows once instead of a linear find per edited seq /
          // local edit below.
          if ((node.kind === 'user' || node.kind === 'steering' || node.kind === 'assistant-step')
            && !(data?.source?.dshce?.op === 'edit')
            && data?.dshceEdit !== true
            && !originals.has(node.anchorSeq)) {
            originals.set(node.anchorSeq, node.key)
          }
          if (node.kind === 'assistant-step') {
            const stepKey = `${node.anchorSeq}:${data?.turn}:${data?.step}`
            if (!assistantSteps.has(stepKey)) assistantSteps.set(stepKey, node)
          }
        }
        const edits = new Map()
        for (const seq of edited) {
          edits.set(seq, originals.get(seq))
        }
        // Local assistant edits: match against the original assistant-step row.
        const local = new Map()
        for (const [key, entry] of localAssistantEdits) {
          const original = assistantSteps.get(`${entry.seq}:${entry.turn}:${entry.step}`)
          if (original !== undefined) {
            local.set(key, { ...entry, original })
            edits.set(entry.seq, original.key)
          }
        }
        return { cuts, edits, latestEditSeq, byTurn, turnProcess, local }
      }
      rebuild(nodes) {
        const derived = this.scan(nodes)
        this.adopt(derived, this.signatureOf(derived.cuts, derived.edits, derived.local, derived.latestEditSeq))
      }
      adopt(derived, signature) {
        this.cuts = derived.cuts
        this.edits = derived.edits
        this.latestEditSeq = derived.latestEditSeq
        this.byTurn = derived.byTurn
        this.turnProcess = derived.turnProcess
        this.localEdits = derived.local
        this.signature = signature
      }
      signatureOf(cuts, edits, local, latestEditSeq) {
        return `${cuts.map((cut) => `${cut.target}:${cut.marker}`).join(',')}|${[...edits.entries()].map(([seq, key]) => `${seq}->${String(key)}`).join(',')}|${[...local.keys()].join(',')}|${[...latestEditSeq.entries()].map(([seq, own]) => `${seq}@${own}`).join(',')}`
      }
      /** Whether a node is already withdrawn by a cut or an edit. */
      isWithdrawn(node) {
        const durableSeq = node.data?.dshceSeq ?? node.anchorSeq
        for (const cut of this.cuts) {
          if (durableSeq >= cut.target && durableSeq <= cut.marker) return true
        }
        const originalKey = this.edits.get(node.anchorSeq)
        if (originalKey !== undefined && node.key === originalKey) return true
        if (node.data?.source?.dshce?.op === 'edit' || node.data?.dshceEdit === true) {
          const latest = this.latestEditSeq.get(node.anchorSeq)
          const own = node.data?.dshceSeq ?? node.anchorSeq
          if (latest !== undefined && own < latest) return true
        }
        return false
      }
      transform(node) {
        // Rewind cuts span durable seqs; an edited row's anchor is its
        // original position, so use its durable seq when recorded.
        const durableSeq = node.data?.dshceSeq ?? node.anchorSeq
        for (const cut of this.cuts) {
          if (durableSeq >= cut.target && durableSeq <= cut.marker) return hiddenNode(node)
        }
        // Several edits of the same message keep one row: the latest durable
        // edit wins, superseded edit rows hide.
        if (node.data?.source?.dshce?.op === 'edit' || node.data?.dshceEdit === true) {
          const latest = this.latestEditSeq.get(node.anchorSeq)
          const own = node.data?.dshceSeq ?? node.anchorSeq
          if (latest !== undefined && own < latest) return hiddenNode(node)
        }
        const originalKey = this.edits.get(node.anchorSeq)
        if (originalKey !== undefined) {
          if (node.key === originalKey) return hiddenNode(node)
          if ((node.kind === 'user' && node.data?.source?.dshce?.op === 'edit')
            || node.data?.dshceEdit === true) {
            const original = this.index.get(originalKey)
            if (original !== undefined) {
              const patch = {}
              if (node.location !== original.location) patch.location = original.location
              // groupTree positions the row in the Chat group tree: a missing
              // value joins the (collapsed) step-run disclosure. Inherit the
              // original's position so the edited row renders in its place.
              if (node.groupTree !== original.groupTree && original.groupTree !== undefined) patch.groupTree = original.groupTree
              if (Object.keys(patch).length > 0) return { ...node, ...patch }
            }
          }
        }
        // A withdrawn turn must not leave its process disclosure row behind:
        // when every other member of the turn is hidden, hide the control.
        if (node.kind === 'turn-process') {
          const turn = node.location?.turn?.turn
          if (typeof turn === 'number') {
            const members = this.byTurn.get(turn)
            if (members !== undefined && members.size > 1) {
              let allHidden = true
              for (const member of members.values()) {
                if (member.key === node.key) continue
                if (!this.isWithdrawn(member)) {
                  allHidden = false
                  break
                }
              }
              if (allHidden) return hiddenNode(node)
            }
          }
        }
        return node
      }
    }

    function installVisibility(ctx) {
      let originalCreate
      let ourWrapper
      let unsubscribe
      let patchedDefinition
      const restore = () => {
        // Identity-checked restore, mirroring dsh-rewind's defensive pattern:
        // another plugin may have wrapped the same definition after us, and
        // its wrapper must survive our unload / re-ensure.
        if (patchedDefinition !== undefined && ourWrapper !== undefined
          && patchedDefinition.create === ourWrapper) {
          patchedDefinition.create = originalCreate
        }
      }
      const ensure = (views) => {
        if (views === undefined || typeof views.entries !== 'function') return
        const definition = views.entries().find((candidate) => candidate.target === 'chat')
        if (definition === undefined) return
        if (patchedDefinition === definition) return
        restore()
        originalCreate = definition.create
        patchedDefinition = definition
        ourWrapper = () => new VisibilityWrapper(originalCreate())
        definition.create = ourWrapper
      }
      const install = (ui) => {
        if (ui?.views === undefined) return
        ensure(ui.views)
        unsubscribe = ui.views.subscribe?.(() => ensure(ui.views))
      }
      const direct = ctx.get('uiConversation')
      if (direct !== undefined) {
        install(direct)
        ctx.effect(() => () => {
          unsubscribe?.()
          restore()
          patchedDefinition = undefined
          originalCreate = undefined
          ourWrapper = undefined
        }, 'dshce visibility wrapper')
        return
      }
      ctx.inject(['uiConversation'], (child) => {
        const ui = child.get('uiConversation')
        child.effect(() => {
          install(ui)
          return () => {
            unsubscribe?.()
            restore()
            patchedDefinition = undefined
            originalCreate = undefined
            ourWrapper = undefined
          }
        }, 'dshce visibility wrapper')
      })
    }

    // ------------------------------------------------------------------ settings
    // The settings namespace is served automatically because the Host Config
    // declares volatile fields; this card renders it with localized labels.
    const SETTINGS_ENTRY_ID = NS
    function rewindEngineField() {
      return {
        field: 'rewindEngine',
        format: (value) => (value === 'builtin' || value === 'dsh-rewind' ? String(value) : 'auto'),
        parse: (text) => (text === 'auto' ? { kind: 'clear' } : { kind: 'set', value: text }),
      }
    }
    function settingsForm(scope) {
      const form = new SettingsFormModel(scope, [rewindEngineField()])
      return {
        form,
        store: form.bind(() => ({
          ...form.shell(),
          engine: form.field('rewindEngine'),
        })),
      }
    }
    function SettingsCard(props) {
      const { t, useSettingsCard } = props
      const state = useSettingsCard((snapshot) => snapshot)
      if (props.view === 'summary') return null
      const disabled = !state.writable || state.saving
      const engine = state.engine.text === 'builtin' || state.engine.text === 'dsh-rewind' ? state.engine.text : 'auto'
      return h(SettingsForm, {
        labels: {
          unavailable: t('settings.unavailable'),
          readOnly: t('settings.readOnly'),
          saveFailed: t('settings.saveFailed'),
          save: t('settings.save'),
          saving: t('settings.saving'),
        },
        state,
        onSave: props.save,
        onDiscard: props.discard,
      },
        h('div', { className: 'dshce-settings-section' },
          h('label', { className: 'dshce-settings-label' }, t('settings.engine.label')),
          h('select', {
            className: 'dshce-settings-select',
            value: engine,
            disabled,
            onChange: (event) => { props.edit('rewindEngine', event.currentTarget.value) },
          },
            h('option', { value: 'auto' }, t('settings.engine.auto')),
            h('option', { value: 'builtin' }, t('settings.engine.builtin')),
            h('option', { value: 'dsh-rewind' }, t('settings.engine.delegate')),
          ),
          h('p', { className: 'dshce-settings-hint' }, t('settings.engine.hint')),
        ),
      )
    }

    // ------------------------------------------------------------------ apply
    return {
      inject: ['slots', 'sessions', 'locale', 'configForms'],
      apply(ctx, config) {
        rootCtx = ctx
        ctx.effect(function* () {
          yield ctx.locale.register(NS, DICTS)
          const t = ctx.locale.bind(NS)
          styleEl = document.createElement('style')
          styleEl.dataset.plugin = 'dsh-conversation-editor'
          styleEl.textContent = STYLE
          document.head.appendChild(styleEl)

          installVisibility(ctx)

          const ui = ctx.get('uiConversation')
          if (ui !== undefined) {
            yield ui.events.register(markerDefinition())
            yield ui.events.register(editUserDefinition())
            yield ui.events.register(editAssistantDefinition())
          } else {
            // uiConversation can mount after us (module load order); register
            // the node Definitions as soon as the service exists. Without
            // them the wrapper has no marker data and nothing gets hidden.
            const injected = ctx.inject(['uiConversation'], (child) => {
              const childUi = child.get('uiConversation')
              child.effect(() => {
                const dispose = [
                  childUi.events.register(markerDefinition()),
                  childUi.events.register(editUserDefinition()),
                  childUi.events.register(editAssistantDefinition()),
                ]
                return () => {
                  for (const fn of dispose) fn()
                }
              }, 'dshce node definitions')
            })
            yield () => {
              if (typeof injected === 'function') injected()
            }
          }

          // When dsh-rewind-plugin is installed (auto mode), its buttons own
          // the rewind surface; we keep only the edit buttons. Checked per
          // render so module load order cannot produce duplicate buttons.
          const UserActions = makeActions(ctx, t, { withRewind: true, config })
          const AssistantActions = makeActions(ctx, t, { withRewind: false, editLabelKey: 'action.editAssistantAria', config })
          // Settings card: the namespace is served because the Host Config
          // declares volatile fields; this card adds localized labels.
          let settingsScope
          try { settingsScope = ctx.configForms.get(SETTINGS_ENTRY_ID) } catch { settingsScope = undefined }
          if (settingsScope !== undefined) {
            const { form, store } = settingsForm(settingsScope)
            ctx.effect(() => () => { form.dispose() }, 'dshce settings form')
            yield ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
              { name: 'plugins.bundle.config', key: NS, locale: NS, inject: () => ({ hooks: { settingsCard: store }, ...form.actions() }) },
              SettingsCard,
            ))
          }
          yield ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register(
            { name: 'conversation.chat.user-actions', id: NS, locale: NS, order: 100 },
            UserActions,
          ))
          yield ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register(
            { name: 'conversation.chat.assistant-actions', id: NS, locale: NS, order: 100 },
            AssistantActions,
          ))

          yield () => {
            closePopover()
            closeDialog()
            styleEl?.remove()
            styleEl = undefined
          }
        }, 'dshce client lifecycle')
      },
    }
  },
})
