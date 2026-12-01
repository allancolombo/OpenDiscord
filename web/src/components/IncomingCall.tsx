/** Aviso de chamada privada chegando (D5): atender ou recusar. */
import { Phone, PhoneOff } from 'lucide-react';
import { declineDmCall, dmTitle, startDmCall } from '../actions';
import { toast, useApp } from '../state';
import { errorMessage } from '../util';
import { Avatar } from './Avatar';

export function IncomingCall() {
  const call = useApp((s) => s.incomingCall);
  const dm = useApp((s) => (call ? s.dms.find((d) => d.id === call.channelId) : undefined));
  if (!call) return null;
  // No grupo (D4), quem liga é um dos participantes.
  const caller = dm?.group ? (dm.group.recipients.find((u) => u.id === call.callerId) ?? dm.recipient) : dm?.recipient;
  const name = caller?.displayName ?? 'Alguém';
  const where = dm?.group ? ` no grupo ${dmTitle(dm)}` : '';
  return (
    <div className="incoming-call" role="alertdialog" aria-label={`${name} está ligando`}>
      <span className="incoming-ring">
        <Avatar user={caller} size={64} />
      </span>
      <div className="incoming-text">
        <strong>{name}</strong>
        <span className="dim small">está ligando{where ? where : ' para você'}…</span>
      </div>
      <div className="incoming-actions">
        <button className="round-btn big danger-fill" onClick={() => declineDmCall(call.channelId)} title="Recusar" aria-label="Recusar chamada">
          <PhoneOff size={20} />
        </button>
        <button
          className="round-btn big ok-fill"
          onClick={() => void startDmCall(call.channelId).catch((err) => toast(errorMessage(err)))}
          title="Atender"
          aria-label="Atender chamada"
        >
          <Phone size={20} />
        </button>
      </div>
    </div>
  );
}
