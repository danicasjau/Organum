import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  Banner,
  Button,
  Checkbox,
  Panel,
  Select,
  Switch,
  Text,
  TextArea,
  TextField,
  useToast,
} from '../../components/ui';
import { errorText, v04, type MailRules } from '../../lib/api/v04';

/** Notification types that can also be emailed (same names as the server). */
const MAIL_TYPES: ReadonlyArray<[string, string]> = [
  ['mention', 'Someone mentions me'],
  ['assignment', 'I am assigned to a task'],
  ['status', 'A task of mine changes status'],
  ['comment', 'New comment on a task I follow'],
  ['dates', 'Dates of my tasks change'],
  ['guest_comment', 'A guest comments on a review link'],
  ['share_expiry', 'A review link expires soon'],
  ['cost_alert', 'Cost Control alerts'],
];

/** Gmail: smtp.gmail.com, STARTTLS on 587, the account address and an app password. */
const GMAIL = { host: 'smtp.gmail.com', port: '587', security: 'starttls' };

function useRun() {
  const toast = useToast();
  const queryClient = useQueryClient();
  return async (job: () => Promise<unknown>, done?: string) => {
    try {
      await job();
      await queryClient.invalidateQueries({ queryKey: ['global-settings'] });
      if (done) toast.push('success', done);
      return true;
    } catch (err) {
      toast.push('danger', errorText(err));
      return false;
    }
  };
}

/** Settings > Email (Admin): the server that sends, and which emails are sent automatically. */
export function EmailSettings() {
  const run = useRun();
  const { data } = useQuery({ queryKey: ['global-settings'], queryFn: () => v04.settings() });
  const [form, setForm] = useState<Record<string, string>>({});
  const [rules, setRules] = useState<MailRules | null>(null);
  const [to, setTo] = useState('');
  useEffect(() => {
    if (!data?.smtp) return;
    const { host, port, username, sender, security } = data.smtp;
    setForm({
      host: host ?? '',
      port: String(port ?? 587),
      username: username ?? '',
      sender: sender ?? '',
      security: security ?? 'starttls',
      password: '',
    });
    if (data.mail) setRules(data.mail);
  }, [data]);
  if (!data) return null;
  if (!data.smtp) return <Banner severity="info">Only Admin can edit email settings.</Banner>;
  const isGmail = form.host === GMAIL.host;
  const field = (key: string, label: string, type = 'text', placeholder = '') => (
    <>
      <Text>{label}</Text>
      <TextField
        aria-label={label}
        type={type}
        autoComplete="off"
        placeholder={placeholder}
        value={form[key] ?? ''}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </>
  );
  return (
    <div className="org-settings__content">
      {!data.smtp_configured && (
        <Banner severity="warning">
          Email is not configured: welcome emails, invitations, password reset and emailed
          notifications are off.
        </Banner>
      )}
      <Panel title="Sending server">
        <div className="org-xpage__bar">
          <Button
            size="sm"
            pressed={isGmail}
            onClick={() =>
              setForm({ ...form, ...GMAIL, username: form.username || form.sender || '' })
            }
          >
            Use Gmail
          </Button>
          <Text size="sm" variant="muted">
            Or any SMTP server (Outlook, your hosting, a mail relay).
          </Text>
        </div>
        {isGmail && (
          <Banner severity="info">
            Gmail: sign in with the Gmail or Google Workspace address as username and sender, and
            an app password (Google account &gt; Security &gt; 2-Step Verification &gt; App
            passwords), not the normal password.
          </Banner>
        )}
        <div className="org-xform">
          {field('host', 'Server', 'text', 'smtp.example.com')}
          {field('port', 'Port', 'number')}
          {field('sender', 'Sender address', 'email', 'studio@example.com')}
          {field('username', 'Username')}
          {field(
            'password',
            data.smtp.has_password
              ? 'Password (unchanged if empty)'
              : isGmail
                ? 'App password'
                : 'Password',
            'password',
          )}
          <Text>Security</Text>
          <Select
            ariaLabel="Security"
            value={form.security ?? 'starttls'}
            onChange={(v) => setForm({ ...form, security: v })}
            options={[
              { value: 'starttls', label: 'STARTTLS' },
              { value: 'ssl', label: 'SSL/TLS' },
              { value: 'none', label: 'None (not encrypted)' },
            ]}
          />
        </div>
        <div className="org-xpage__bar">
          <Button
            variant="primary"
            onClick={() =>
              void run(
                () =>
                  v04.putSmtp({
                    ...form,
                    port: Number(form.port) || 587,
                    password: form.password || null,
                  }),
                'Email server saved',
              )
            }
          >
            Save server
          </Button>
          <TextField
            aria-label="Test address"
            placeholder="address for a test"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <Button
            disabled={!data.smtp_configured || !to.includes('@')}
            onClick={() => void run(() => v04.testSmtp(to), 'Test email sent')}
          >
            Send test email
          </Button>
          <Button
            disabled={!data.smtp_configured || !to.includes('@')}
            onClick={() => void run(() => v04.testSmtp(to, 'welcome'), 'Welcome preview sent')}
          >
            Send welcome preview
          </Button>
        </div>
      </Panel>
      {rules && (
        <>
          <Panel title="Welcome email">
            <Switch
              label="Email new people when their account is created"
              checked={rules.welcome}
              onChange={(welcome) => setRules({ ...rules, welcome })}
            />
            <Text size="sm" variant="muted">
              It has a button to choose a password (valid 72 hours). The password is never
              emailed. {'{name}'} and {'{username}'} are replaced.
            </Text>
            <div className="org-xform">
              <Text>Subject</Text>
              <TextField
                aria-label="Welcome subject"
                value={rules.welcome_subject}
                onChange={(e) => setRules({ ...rules, welcome_subject: e.target.value })}
              />
              <Text>Message</Text>
              <TextArea
                aria-label="Welcome message"
                rows={6}
                value={rules.welcome_message}
                onChange={(e) => setRules({ ...rules, welcome_message: e.target.value })}
              />
              <Text>Footer</Text>
              <TextField
                aria-label="Email footer"
                value={rules.footer}
                onChange={(e) => setRules({ ...rules, footer: e.target.value })}
              />
            </div>
          </Panel>
          <Panel title="Notifications by email">
            <Switch
              label="Also email these notifications"
              checked={rules.notifications}
              onChange={(notifications) => setRules({ ...rules, notifications })}
            />
            <div className="org-xmulti__list" role="group" aria-label="Emailed notifications">
              {MAIL_TYPES.map(([id, label]) => (
                <Checkbox
                  key={id}
                  label={label}
                  disabled={!rules.notifications}
                  checked={rules.types.includes(id)}
                  onChange={(on) =>
                    setRules({
                      ...rules,
                      types: on ? [...rules.types, id] : rules.types.filter((x) => x !== id),
                    })
                  }
                />
              ))}
            </div>
            <Text size="sm" variant="muted">
              Emails are HTML with a plain-text copy. Each person can still turn a type off in
              their notification settings.
            </Text>
          </Panel>
          <div className="org-xpage__bar">
            <Button
              variant="primary"
              disabled={!rules.welcome_subject.trim()}
              onClick={() => void run(() => v04.putMailRules(rules), 'Email automations saved')}
            >
              Save automations
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
