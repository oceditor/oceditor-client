import { useEffect, type ReactNode } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { blocksToText, type RichDoc } from '@oceditor/core'
import { cn } from './ui'

function ToolbarButton({
  active,
  onClick,
  label,
  children
}: {
  active?: boolean
  onClick: () => void
  label: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'flex h-7 min-w-7 items-center justify-center rounded px-1.5 text-xs transition',
        active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-raised hover:text-ink'
      )}
    >
      {children}
    </button>
  )
}

function insertText(editor: Editor, text: string): void {
  editor.chain().focus().insertContent(text).run()
}

export function RichTextEditor({
  value,
  onChange,
  placeholder = '开始书写…',
  editable = true,
  toolbar = true,
  minHeight = 200,
  className
}: {
  value: RichDoc
  onChange: (doc: RichDoc, text: string) => void
  placeholder?: string
  editable?: boolean
  toolbar?: boolean
  minHeight?: number
  className?: string
}) {
  const editor = useEditor({
    extensions: [StarterKit, Placeholder.configure({ placeholder })],
    content: value as object,
    editable,
    editorProps: {
      attributes: {
        class: 'rich focus:outline-none'
      }
    },
    onUpdate: ({ editor: instance }) => {
      onChange(instance.getJSON() as RichDoc, blocksToText(instance.getJSON() as RichDoc))
    }
  })

  useEffect(() => {
    if (!editor) return
    const current = JSON.stringify(editor.getJSON())
    const incoming = JSON.stringify(value)
    if (current !== incoming) editor.commands.setContent(value as object, false)
  }, [editor, value])

  useEffect(() => {
    editor?.setEditable(editable)
  }, [editor, editable])

  if (!editor) return null

  return (
    <div className={cn('rounded-lg border border-line bg-surface', className)}>
      {toolbar ? (
        <div className="flex flex-wrap items-center gap-0.5 border-b border-line px-2 py-1.5">
          <ToolbarButton
            label="加粗"
            active={editor.isActive('bold')}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <strong>B</strong>
          </ToolbarButton>
          <ToolbarButton
            label="斜体"
            active={editor.isActive('italic')}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <em>I</em>
          </ToolbarButton>
          <ToolbarButton
            label="删除线"
            active={editor.isActive('strike')}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <span className="line-through">S</span>
          </ToolbarButton>
          <span className="mx-1 h-4 w-px bg-line" />
          <ToolbarButton
            label="一级标题"
            active={editor.isActive('heading', { level: 1 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          >
            H1
          </ToolbarButton>
          <ToolbarButton
            label="二级标题"
            active={editor.isActive('heading', { level: 2 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            H2
          </ToolbarButton>
          <ToolbarButton
            label="三级标题"
            active={editor.isActive('heading', { level: 3 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          >
            H3
          </ToolbarButton>
          <span className="mx-1 h-4 w-px bg-line" />
          <ToolbarButton
            label="无序列表"
            active={editor.isActive('bulletList')}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            • 列表
          </ToolbarButton>
          <ToolbarButton
            label="有序列表"
            active={editor.isActive('orderedList')}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            1. 列表
          </ToolbarButton>
          <ToolbarButton
            label="引用块"
            active={editor.isActive('blockquote')}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            “”
          </ToolbarButton>
          <ToolbarButton
            label="代码块"
            active={editor.isActive('codeBlock')}
            onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          >
            {'</>'}
          </ToolbarButton>
          <ToolbarButton label="分隔线" onClick={() => editor.chain().focus().setHorizontalRule().run()}>
            —
          </ToolbarButton>
          <span className="mx-1 h-4 w-px bg-line" />
          <ToolbarButton
            label="插入角色提及 @"
            onClick={() => {
              const name = window.prompt('提及角色名（正文输入 @名字 即可建立关联）')
              if (name?.trim()) insertText(editor, `@${name.trim()} `)
            }}
          >
            @
          </ToolbarButton>
          <ToolbarButton
            label="插入条目引用 [[ ]]"
            onClick={() => {
              const title = window.prompt('引用条目标题（正文输入 [[标题]] 即可建立双链）')
              if (title?.trim()) insertText(editor, `[[${title.trim()}]] `)
            }}
          >
            [[ ]]
          </ToolbarButton>
          <span className="mx-1 h-4 w-px bg-line" />
          <ToolbarButton label="撤销" onClick={() => editor.chain().focus().undo().run()}>
            ↶
          </ToolbarButton>
          <ToolbarButton label="重做" onClick={() => editor.chain().focus().redo().run()}>
            ↷
          </ToolbarButton>
        </div>
      ) : null}
      <div className="px-4 py-3" style={{ minHeight }} onClick={() => editor.chain().focus().run()}>
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}
