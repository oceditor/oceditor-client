import { Field, Input } from './ui'
import {
  AUTH_METHOD_OPTIONS,
  authMethodOption,
  type ConnectionAuth
} from '../data/connectionAuth'

interface LoginFieldsProps {
  auth: ConnectionAuth
  onChange(patch: Partial<ConnectionAuth>): void
  disabled?: boolean
}

/** 登录表单：方式选择 + 用户名 + 密钥；欢迎页与设置页共用。 */
export function LoginFields({ auth, onChange, disabled }: LoginFieldsProps) {
  const option = authMethodOption(auth.method)

  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {AUTH_METHOD_OPTIONS.map((item) => {
          const active = item.value === auth.method
          return (
            <button
              key={item.value}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ method: item.value })}
              className={[
                'rounded-md border px-2.5 py-1 text-[11px] transition-colors',
                active
                  ? 'border-accent bg-accent-soft text-ink'
                  : 'border-line text-muted hover:text-ink'
              ].join(' ')}
            >
              {item.label}
            </button>
          )
        })}
      </div>

      <Field label={option.usernameLabel}>
        <Input
          value={auth.username}
          disabled={disabled}
          placeholder="服务端创建的用户名，例如 admin"
          onChange={(event) => onChange({ username: event.target.value })}
        />
      </Field>

      <Field label={option.secretLabel} hint={option.hint}>
        <Input
          type="password"
          value={auth.secret}
          disabled={disabled}
          placeholder={
            auth.method === 'apikey'
              ? 'ocp_<id>_<secret>'
              : auth.method === 'invite'
                ? 'oci_<id>_<secret>'
                : auth.method === 'bootstrap'
                  ? 'ocb_… （见服务端启动日志）'
                  : '账号密码'
          }
          onChange={(event) => onChange({ secret: event.target.value })}
        />
      </Field>
    </>
  )
}
