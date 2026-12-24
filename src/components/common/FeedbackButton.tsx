import { useRef, useState, type FormEvent } from 'react';
import { CheckCircle, MessageSquare, Send, X } from 'lucide-react';
import version from '../../version.txt?raw';
import { hint } from './ToolbarHint';

const recipient = 'hello@lightcodelabs.studio';
const accessKey = import.meta.env.VITE_WEB3FORMS_KEY;

export function FeedbackButton({ className }: { className: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [topic, setTopic] = useState('General feedback');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const sending = status === 'sending';
  const subject = `LEW V${version.trim()} - ${topic}`;
  const field = 'mt-1 block w-full rounded-md border border-slate-300 bg-white p-2 text-sm font-normal dark:border-slate-700 dark:bg-slate-950';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accessKey || sending || !message.trim() || new FormData(event.currentTarget).has('botcheck')) return;
    setStatus('sending');
    try {
      const response = await fetch('https://api.web3forms.com/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        referrerPolicy: 'origin',
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          access_key: accessKey,
          from_name: 'LightCode Labs - LED Engineering Workspace',
          subject,
          message: message.trim(),
          ...(email.trim() && { email: email.trim() }),
          botcheck: '',
        }),
      });
      if (!response.ok || (await response.json()).success !== true) {
        setStatus('error');
        return;
      }
      setStatus('sent');
      setTopic('General feedback');
      setMessage('');
      setEmail('');
    } catch {
      setStatus('error');
    }
  }

  return <>
    <button type="button" className={className} {...hint('Feedback', 'Report a problem or suggest an improvement.')} aria-label="Feedback" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      <MessageSquare size={16} className="hidden sm:block" aria-hidden="true" />Feedback
    </button>
    <dialog ref={dialog} aria-labelledby="feedback-title" onClose={() => {
      if (status === 'sent') setStatus('idle');
    }}
      className="w-[min(30rem,calc(100vw-1.5rem))] rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-900 shadow-2xl backdrop:bg-slate-950/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <div className="mb-4 flex items-center justify-between">
        <h2 id="feedback-title" className="text-lg font-semibold">Share feedback</h2>
        <button type="button" aria-label="Close feedback" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => dialog.current?.close()}>
          <X size={18} />
        </button>
      </div>
      {status === 'sent' ? (
        <div className="text-center">
          <CheckCircle className="mx-auto mb-3 text-emerald-600" size={32} />
          <p role="status">Thanks! Your feedback has been sent.</p>
          <button type="button" className="mt-4 rounded-md bg-sky-700 px-4 py-2 font-semibold text-white" onClick={() => dialog.current?.close()}>Done</button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={sending} className="grid min-w-0 gap-4">
            <input type="checkbox" name="botcheck" hidden tabIndex={-1} autoComplete="off" />
            <label className="font-medium">Topic
              <select className={field} value={topic} onChange={event => setTopic(event.target.value)}>
                <option>General feedback</option>
                <option>Bug report</option>
                <option>Feature request</option>
              </select>
            </label>
            <label className="font-medium">Message
              <textarea required className={field} rows={5} maxLength={1000} value={message}
                placeholder="What worked well, or what could we improve?"
                onChange={event => setMessage(event.target.value)} />
            </label>
            <label className="font-medium">Reply email (optional)
              <input type="email" autoComplete="email" className={field} maxLength={254} value={email}
                placeholder="you@example.com" onChange={event => setEmail(event.target.value)} />
            </label>
          </fieldset>
          {!accessKey || status === 'error' ? (
            <p role="alert" className="mt-3 text-red-700 dark:text-red-300">
              {accessKey ? 'We could not confirm delivery. Try again or email ' : 'Sending is unavailable. Email '}
              <a className="break-all underline" href={`mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`}>{recipient}</a>.
            </p>
          ) : (
            <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
              Sent via Web3Forms to {recipient}. No project files are attached.
            </p>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
            <button type="button" className="p-2 font-medium" onClick={() => dialog.current?.close()}>{sending ? 'Close' : 'Cancel'}</button>
            <button type="submit" disabled={sending || !message.trim() || !accessKey}
              className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50">
              <Send size={16} />{sending ? 'Sending...' : 'Send feedback'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  </>;
}
