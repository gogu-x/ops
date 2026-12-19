import { Input, Select } from 'antd'
import type { ServiceParameterField } from '../api/services'

interface Props {
  fields: ServiceParameterField[]
  values: Record<string, string>
  optionalOverrides?: boolean
  disabled?: boolean
  onChange: (flag: string, value: string) => void
}

export function ServiceParameterInputs({ fields, values, optionalOverrides = false, disabled = false, onChange }: Props) {
  if (!fields.length) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {fields.map((field) => (
        <label key={field.flag} className="gp-field">
          <span>
            {field.label}
            {!optionalOverrides && field.required && <span style={{ color: '#e11d48', marginLeft: 4 }}>*</span>}
          </span>
          {field.kind === 'select' ? (
            <Select
              value={values[field.flag] || undefined}
              allowClear={optionalOverrides || !field.required}
              disabled={disabled}
              placeholder={optionalOverrides ? '沿用实例值' : field.flag}
              options={(field.options || []).map((opt) => ({ label: opt, value: opt }))}
              onChange={(val) => onChange(field.flag, val ?? '')}
            />
          ) : (
            <Input
              value={values[field.flag] ?? ''}
              disabled={disabled}
              inputMode={field.kind === 'integer' ? 'numeric' : 'text'}
              placeholder={optionalOverrides ? '沿用实例值' : field.flag}
              onChange={(e) => onChange(field.flag, e.target.value)}
            />
          )}
        </label>
      ))}
    </div>
  )
}
