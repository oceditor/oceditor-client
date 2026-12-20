import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'

type SetDocMessage = {
  type: 'setDoc'
  txId: number
  rev: number
  doc: unknown
  text?: string
}

type EditorMessage = SetDocMessage | { type: 'ack' | 'nack'; txId: number }

const host = (window as unknown as {
  chrome?: { webview?: { postMessage: (value: unknown) => void; addEventListener: (name: string, cb: (event: { data: unknown }) => void) => void } }
}).chrome?.webview

function post(message: unknown): void {
  host?.postMessage(message)
}

let baseRev = 0
let localTx = 0
let applyingRemote = false

const editor = new Editor({
  element: document.getElementById('editor')!,
  extensions: [
    StarterKit.configure({
      history: false
    })
  ],
  content: { type: 'doc', content: [{ type: 'paragraph' }] },
  editorProps: {
    attributes: {
      class: 'oc-editor-content',
      spellcheck: 'false'
    }
  },
  onUpdate: () => {
    if (applyingRemote) return
    scheduleIntent()
  }
})

let timer: number | null = null

function scheduleIntent(): void {
  if (timer !== null) window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    timer = null
    localTx += 1
    post({
      type: 'intent',
      txId: localTx,
      baseRev,
      doc: editor.getJSON(),
      text: editor.getText({ blockSeparator: '\n' })
    })
  }, 300)
}

function insertUndoRedo(kind: 'undo' | 'redo'): void {
  if (timer !== null) {
    window.clearTimeout(timer)
    timer = null
    localTx += 1
    post({
      type: 'intent',
      txId: localTx,
      baseRev,
      doc: editor.getJSON(),
      text: editor.getText({ blockSeparator: '\n' })
    })
  }
  post({ type: kind })
}

function applySetDoc(message: SetDocMessage): void {
  applyingRemote = true
  try {
    editor.commands.setContent(message.doc as object, false)
    baseRev = message.rev
  } finally {
    applyingRemote = false
  }
}

host?.addEventListener('message', (event) => {
  const message = event.data as EditorMessage | null
  if (!message || typeof message !== 'object') return
  if (message.type === 'setDoc') applySetDoc(message)
})

document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) => {
  button.addEventListener('click', () => {
    const action = button.dataset.action
    switch (action) {
      case 'bold':
        editor.chain().focus().toggleBold().run()
        break
      case 'italic':
        editor.chain().focus().toggleItalic().run()
        break
      case 'strike':
        editor.chain().focus().toggleStrike().run()
        break
      case 'h1':
        editor.chain().focus().toggleHeading({ level: 1 }).run()
        break
      case 'h2':
        editor.chain().focus().toggleHeading({ level: 2 }).run()
        break
      case 'bullet':
        editor.chain().focus().toggleBulletList().run()
        break
      case 'ordered':
        editor.chain().focus().toggleOrderedList().run()
        break
      case 'quote':
        editor.chain().focus().toggleBlockquote().run()
        break
      case 'code':
        editor.chain().focus().toggleCodeBlock().run()
        break
      case 'undo':
        insertUndoRedo('undo')
        break
      case 'redo':
        insertUndoRedo('redo')
        break
    }
  })
})

editor.view.dom.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase()
  if (!(event.ctrlKey || event.metaKey)) return
  if (key === 'z' && !event.shiftKey) {
    event.preventDefault()
    insertUndoRedo('undo')
    return
  }
  if ((key === 'z' && event.shiftKey) || key === 'y') {
    event.preventDefault()
    insertUndoRedo('redo')
    return
  }
  if (key === 's') {
    event.preventDefault()
    post({ type: 'save' })
  }
})

post({ type: 'ready' })
