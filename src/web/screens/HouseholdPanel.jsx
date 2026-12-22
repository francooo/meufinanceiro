/* Configurações > Casa (fase 3): criar casa, convidar por código, entrar com
   o código de alguém, ver e tirar moradores, sair. Só as listas de compras que
   cada um escolhe compartilhar ficam com a casa; finanças continuam de cada um.
   Espelho de mobile/src/screens/HouseholdPanel.jsx. */
import { useRef, useState } from "react";
import { Copy, Home, KeyRound, LogOut, Pencil, Plus, UserMinus, UserPlus } from "lucide-react";
import { Button, Chip, IconAction, Panel } from "../ui/core.jsx";
import { TextInput } from "../ui/form.jsx";
import { uid } from "../lib/format.js";

const firstName = (m) => (m.name ? m.name.split(" ")[0] : m.email);
const untilLabel = (ms) =>
  new Date(ms).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function HouseholdPanel({ houses }) {
  const { households, me, error: loadError } = houses;
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [renaming, setRenaming] = useState(null); // { id, name }
  const [invite, setInvite] = useState(null); // { houseId, code, expiresAt }
  const [copied, setCopied] = useState(false);
  /* Id da casa nova: reusado se a criação falhar e a pessoa tentar de novo. */
  const newId = useRef(uid());

  const run = async (fn) => {
    setError("");
    try {
      return await fn();
    } catch (err) {
      setError(err.message);
      return null;
    }
  };

  const create = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    const ok = await run(() => houses.create(name.trim(), newId.current));
    if (ok) {
      setName("");
      newId.current = uid();
    }
  };

  const join = async (e) => {
    e.preventDefault();
    if (code.replace(/[^0-9a-z]/gi, "").length !== 8) return;
    const ok = await run(() => houses.join(code));
    if (ok) setCode("");
  };

  const makeInvite = async (h) => {
    const out = await run(() => houses.invite(h.id));
    if (out) {
      setCopied(false);
      setInvite({ houseId: h.id, houseName: h.name, ...out });
    }
  };

  const copyInvite = async () => {
    const text = `Entre na casa “${invite.houseName}” no Meu Financeiro: abra Configurações › Casa › Entrar com código e digite ${invite.code}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch (err) {
      setError(`Não foi possível copiar: ${err.message}`);
    }
  };

  const leave = (h) => {
    const alone = h.members.length === 1;
    const msg = alone
      ? `Sair de “${h.name}”? Você é a única pessoa na casa: ela deixa de existir e as listas dela voltam a ser só suas.`
      : `Sair de “${h.name}”? Você deixa de ver as listas da casa. Elas continuam com os outros moradores.`;
    if (window.confirm(msg)) run(() => houses.removeMember(h.id, me));
  };

  const kick = (h, m) => {
    if (window.confirm(`Tirar ${firstName(m)} de “${h.name}”? A pessoa deixa de ver as listas da casa. Os itens que ela adicionou ficam.`)) {
      run(() => houses.removeMember(h.id, m.email));
    }
  };

  const saveName = async (e) => {
    e.preventDefault();
    if (!renaming?.name.trim()) return;
    const ok = await run(async () => {
      await houses.rename(renaming.id, renaming.name.trim());
      return true;
    });
    if (ok) setRenaming(null);
  };

  return (
    <Panel>
      <h2 className="font-display font-semibold text-[22px] mb-1 text-heading">Casa</h2>
      <p className="text-sm text-muted mb-4">
        Compartilhe listas de compras com quem mora com você. Cada um continua com as próprias finanças. Os moradores veem o nome e o
        e-mail uns dos outros e as listas que forem compartilhadas.
      </p>

      {loadError ? (
        <div className="py-2">
          <p className="text-[14px] text-coral">{loadError}</p>
          <button type="button" className="text-[13px] font-semibold text-positive mt-1" onClick={() => houses.load().catch((err) => console.warn("casas:", err.message))}>
            Tentar novamente
          </button>
        </div>
      ) : households == null ? (
        <p className="text-[15px] text-muted py-2">Carregando…</p>
      ) : households.length === 0 ? (
        <p className="text-[15px] text-muted py-2">Você ainda não está em nenhuma casa.</p>
      ) : (
        households.map((h) => (
          <div key={h.id} className="py-3 border-t border-line first:border-t-0">
            {renaming?.id === h.id ? (
              <form onSubmit={saveName} className="flex flex-wrap gap-2 mb-2">
                <div className="flex-1 min-w-[180px]">
                  <TextInput aria-label="Nome da casa" autoFocus value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} />
                </div>
                <Button type="submit" size="sm">Salvar</Button>
                <Button variant="ghost" size="sm" onClick={() => setRenaming(null)}>Cancelar</Button>
              </form>
            ) : (
              <div className="flex items-center gap-2 mb-1">
                <Home size={18} className="text-positive" />
                <p className="text-[15px] font-semibold text-ink flex-1 truncate">{h.name}</p>
                {h.myRole === "owner" && <IconAction icon={Pencil} label={`Renomear ${h.name}`} onClick={() => setRenaming({ id: h.id, name: h.name })} />}
              </div>
            )}
            {h.members.map((m) => (
              <div key={m.email} className="flex items-center gap-2 pl-6 py-1">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] text-ink truncate">
                    {m.name || m.email}
                    {m.email === me ? " (você)" : ""}
                  </p>
                  {m.name && <p className="text-[12px] text-muted truncate">{m.email}</p>}
                </div>
                {m.role === "owner" && <Chip tone="green">Administra</Chip>}
                {h.myRole === "owner" && m.email !== me && <IconAction icon={UserMinus} label={`Tirar ${firstName(m)}`} onClick={() => kick(h, m)} />}
              </div>
            ))}
            {invite?.houseId === h.id && (
              <div className="ml-6 mt-2 rounded-xl border border-line bg-surface-2 p-3">
                <p className="font-display text-[26px] tracking-widest text-heading tabular-nums">{invite.code}</p>
                <p className="text-[13px] text-muted">
                  Vale para uma pessoa, até {untilLabel(invite.expiresAt)}. Quem receber abre Configurações › Casa › Entrar com código.
                </p>
                <Button variant="secondary" size="sm" icon={Copy} className="mt-2" onClick={copyInvite}>
                  {copied ? "Copiado" : "Copiar convite"}
                </Button>
              </div>
            )}
            <div className="flex gap-2 pl-6 mt-2">
              {h.myRole === "owner" && (
                <Button variant="secondary" size="sm" icon={UserPlus} onClick={() => makeInvite(h)}>
                  Convidar
                </Button>
              )}
              <Button variant="secondary" size="sm" icon={LogOut} onClick={() => leave(h)}>
                Sair
              </Button>
            </div>
          </div>
        ))
      )}

      <form onSubmit={create} className="mt-4 flex flex-wrap gap-2">
        <div className="flex-1 min-w-[180px]">
          <TextInput aria-label="Nome da nova casa" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Apê da Vila" maxLength={60} />
        </div>
        <Button type="submit" icon={Plus} disabled={!name.trim() || households == null}>
          Criar casa
        </Button>
      </form>
      <form onSubmit={join} className="mt-2 flex flex-wrap gap-2">
        <div className="flex-1 min-w-[180px]">
          <TextInput aria-label="Código do convite" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 9))} placeholder="Código do convite (ABCD-1234)" maxLength={9} />
        </div>
        <Button type="submit" variant="secondary" icon={KeyRound} disabled={code.replace(/[^0-9a-z]/gi, "").length !== 8 || households == null}>
          Entrar com código
        </Button>
      </form>
      {error && <p className="mt-2 text-[13px] text-coral">{error}</p>}
    </Panel>
  );
}
