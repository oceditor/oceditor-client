import { useEffect, useState } from 'react'
import type { FieldDef, FieldValue } from '@oceditor/core'
import { parseTags, tagsToInput } from '../lib/format'
import { Checkbox, Input, Select, Textarea, cn } from './ui'

export function TextListInput({
  value,
  onChange,
  placeholder
}: {
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
}) {
  const [text, setText] = useState(tagsToInput(value))
  useEffect(() => setText(tagsToInput(value)), [value])
  return (
    <Input
      value={text}
      placeholder={placeholder}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onChange(parseTags(text))}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onChange(parseTags(text))
      }}
    />
  )
}

export function FieldControl({
  def,
  value,
  onChange
}: {
  def: FieldDef
  value: FieldValue
  onChange: (value: FieldValue) => void
}) {
  if (def.type === 'boolean') {
    return <Checkbox checked={value === true} onChange={onChange} label={def.label} />
  }
  if (def.type === 'number' || def.type === 'rating') {
    return (
      <Input
        type="number"
        min={def.type === 'rating' ? 1 : undefined}
        max={def.type === 'rating' ? 5 : undefined}
        value={typeof value === 'number' ? value : ''}
        onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
      />
    )
  }
  if (def.type === 'longtext') {
    return (
      <Textarea
        rows={3}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => onChange(event.target.value)}
      />
    )
  }
  if (def.type === 'select') {
    return (
      <Select value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value)}>
        <option value="">未设置</option>
        {(def.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </Select>
    )
  }
  if (def.type === 'multiSelect' || def.type === 'tags') {
    const selected = Array.isArray(value) ? value : []
    if ((def.options ?? []).length === 0) {
      return (
        <Input
          value={selected.join('、')}
          placeholder="用顿号或逗号分隔"
          onChange={(event) => onChange(parseTags(event.target.value))}
        />
      )
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        {(def.options ?? []).map((option) => {
          const active = selected.includes(option)
          return (
            <button
              key={option}
              type="button"
              onClick={() => onChange(active ? selected.filter((item) => item !== option) : [...selected, option])}
              className={cn('chip', active && 'border-accent bg-accent-soft text-accent')}
            >
              {option}
            </button>
          )
        })}
      </div>
    )
  }
  return (
    <Input
      type={def.type === 'date' ? 'date' : 'text'}
      value={typeof value === 'string' ? value : ''}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
