/* Configuracoes › Casa (fase 3): criar uma casa, convidar por codigo, entrar
   com o codigo de alguem, ver os moradores, tirar morador e sair.
   So as listas de compras que a pessoa escolhe compartilhar ficam com a casa;
   financas continuam de cada um. Espelho de src/web/screens/HouseholdPanel.jsx. */
import { useRef, useState } from "react";
import { Alert, Share, Text, View } from "react-native";
import { Home, KeyRound, LogOut, Pencil, Plus, UserMinus, UserPlus } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { Button, Chip, IconButton, Panel, SectionTitle, Skeleton } from "../ui/kit";
import { Field, TextField } from "../ui/fields";
import { Sheet } from "../ui/Sheet";
import { uid } from "../core/uid";
import { NUM, useTheme } from "../ui/theme";

const message = (err, fallback) => (err?.message === "unauthorized" ? "Sua sessão expirou." : err?.message || fallback);
const firstName = (m) => (m.name ? m.name.split(" ")[0] : m.email);

/* Nome da casa: criar (house null) ou renomear. O id da casa nova nasce na
   abertura da folha e e reusado se o envio falhar e a pessoa tentar de novo. */
function NameSheet({ house, onClose, onSave }) {
  const [name, setName] = useState(house?.name || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const idRef = useRef(uid());
  const trimmed = name.trim();
  const save = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(trimmed, idRef.current);
      onClose();
    } catch (err) {
      setError(message(err, "Não foi possível salvar."));
      setBusy(false);
    }
  };
  return (
    <Sheet
      visible
      title={house ? "Renomear casa" : "Criar casa"}
      subtitle={house ? undefined : "Depois você convida quem mora com você."}
      onClose={busy ? () => {} : onClose}
      onSave={save}
      canSave={!!trimmed && !busy}
      saveLabel={busy ? "Salvando…" : house ? "Salvar" : "Criar casa"}
    >
      <Field label="Nome da casa" error={error || undefined}>
        <TextField value={name} onChangeText={setName} placeholder="Ex.: Apê da Vila" maxLength={60} autoFocus />
      </Field>
    </Sheet>
  );
}

function JoinSheet({ onClose, onJoin }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const clean = code.replace(/[^0-9a-z]/gi, "");
  const save = async () => {
    if (clean.length !== 8 || busy) return;
    setBusy(true);
    setError("");
    try {
      await onJoin(code);
      onClose();
    } catch (err) {
      setError(message(err, "Não foi possível entrar na casa."));
      setBusy(false);
    }
  };
  return (
    <Sheet
      visible
      title="Entrar com código"
      subtitle="Peça o código a quem administra a casa."
      onClose={busy ? () => {} : onClose}
      onSave={save}
      canSave={clean.length === 8 && !busy}
      saveLabel={busy ? "Entrando…" : "Entrar na casa"}
    >
      <Field label="Código do convite" error={error || undefined}>
        <TextField value={code} onChangeText={(t) => setCode(t.toUpperCase().slice(0, 9))} placeholder="ABCD-1234" maxLength={9} autoFocus />
      </Field>
      <Text className="font-brand text-[13px] text-muted leading-5">
        Ao entrar, os moradores passam a ver seu nome, seu e-mail e as listas que vocês compartilharem. Suas finanças continuam só suas.
      </Text>
    </Sheet>
  );
}

/* O codigo so existe nesta tela (o servidor guarda o HMAC). */
function InviteSheet({ house, invite, onClose }) {
  const when = new Date(invite.expiresAt);
  const until = `${String(when.getDate()).padStart(2, "0")}/${String(when.getMonth() + 1).padStart(2, "0")} às ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  const text = `Entre na casa “${house.name}” no Meu Financeiro: abra Ajustes › Casa › Entrar com código e digite ${invite.code}`;
  return (
    <Sheet visible title={`Convite para ${house.name}`} onClose={onClose} onSave={() => Share.share({ message: text }).catch((err) => console.warn("compartilhar convite:", err?.message))} canSave saveLabel="Enviar código">
      <Text className="font-display text-[34px] text-heading text-center tracking-widest" style={NUM} selectable>
        {invite.code}
      </Text>
      <Text className="font-brand text-[13px] text-muted leading-5 text-center">
        Vale para uma pessoa, até {until}. Quem receber abre Ajustes › Casa › Entrar com código.
      </Text>
    </Sheet>
  );
}

export default function HouseholdPanel({ households, me, error, onRetry, actions }) {
  const { colors } = useTheme();
  const [sheet, setSheet] = useState(null); // { mode: "create"|"rename"|"join"|"invite", house?, invite? }
  const [rowError, setRowError] = useState("");

  const run = async (fn, fallback) => {
    setRowError("");
    try {
      return await fn();
    } catch (err) {
      if (err?.message !== "unauthorized") setRowError(message(err, fallback));
      return null;
    }
  };

  const invite = async (house) => {
    const out = await run(() => actions.invite(house.id), "Não foi possível gerar o convite.");
    if (out) setSheet({ mode: "invite", house, invite: out });
  };

  const leave = (house) => {
    const alone = house.members.length === 1;
    Alert.alert(
      `Sair de “${house.name}”?`,
      alone
        ? "Você é a única pessoa na casa: ela deixa de existir e as listas dela voltam a ser só suas."
        : "Você deixa de ver as listas da casa. Elas continuam com os outros moradores.",
      [
        { text: "Cancelar", style: "cancel" },
        { text: "Sair da casa", style: "destructive", onPress: () => run(() => actions.removeMember(house.id, me), "Não foi possível sair da casa.") },
      ]
    );
  };

  const kick = (house, m) =>
    Alert.alert(`Tirar ${firstName(m)} da casa?`, "A pessoa deixa de ver as listas da casa. Os itens que ela adicionou ficam.", [
      { text: "Cancelar", style: "cancel" },
      { text: "Tirar da casa", style: "destructive", onPress: () => run(() => actions.removeMember(house.id, m.email), "Não foi possível tirar o morador.") },
    ]);

  return (
    <Panel>
      <SectionTitle>Casa</SectionTitle>
      <Text className="font-brand text-[13px] text-muted leading-5 mb-3">
        Compartilhe listas de compras com quem mora com você. Cada um continua com as próprias finanças.
      </Text>

      {error ? (
        <View className="gap-2 py-2">
          <Text className="font-brand text-[14px] text-coral">{error}</Text>
          <Touchable variant="icon" onPress={onRetry} className="self-start py-1">
            <Text className="font-brand-semibold text-[13px] text-positive">Tentar novamente</Text>
          </Touchable>
        </View>
      ) : households == null ? (
        <View className="gap-2 py-2">
          <Skeleton height={40} />
        </View>
      ) : households.length === 0 ? (
        <Text className="font-brand text-[14px] text-muted py-2">Você ainda não está em nenhuma casa.</Text>
      ) : (
        households.map((h, i) => (
          <View key={h.id} className={"py-3 gap-2 " + (i > 0 ? "border-t border-line" : "")}>
            <View className="flex-row items-center gap-2">
              <Home size={18} color={colors.positive} />
              <Text className="font-brand-semibold text-[15px] text-ink flex-1" numberOfLines={1}>{h.name}</Text>
              {h.myRole === "owner" ? <IconButton icon={Pencil} label={`Renomear ${h.name}`} onPress={() => setSheet({ mode: "rename", house: h })} /> : null}
            </View>
            {h.members.map((m) => (
              <View key={m.email} className="flex-row items-center gap-2 pl-6">
                <View className="flex-1 min-w-0">
                  <Text className="font-brand text-[14px] text-ink" numberOfLines={1}>
                    {m.name || m.email}{m.email === me ? " (você)" : ""}
                  </Text>
                  {m.name ? <Text className="font-brand text-[12px] text-muted" numberOfLines={1}>{m.email}</Text> : null}
                </View>
                {m.role === "owner" ? <Chip tone="green">Administra</Chip> : null}
                {h.myRole === "owner" && m.email !== me ? <IconButton icon={UserMinus} label={`Tirar ${firstName(m)}`} onPress={() => kick(h, m)} /> : null}
              </View>
            ))}
            <View className="flex-row gap-2 pl-6">
              {h.myRole === "owner" ? <Button label="Convidar" icon={UserPlus} size="sm" variant="secondary" onPress={() => invite(h)} /> : null}
              <Button label="Sair" icon={LogOut} size="sm" variant="secondary" onPress={() => leave(h)} />
            </View>
          </View>
        ))
      )}

      {rowError ? <Text className="font-brand text-[13px] text-coral mt-2">{rowError}</Text> : null}

      <View className="flex-row gap-2 mt-3">
        <View className="flex-1">
          <Button label="Criar casa" icon={Plus} variant="secondary" full disabled={households == null} onPress={() => setSheet({ mode: "create" })} />
        </View>
        <View className="flex-1">
          <Button label="Tenho um código" icon={KeyRound} variant="secondary" full disabled={households == null} onPress={() => setSheet({ mode: "join" })} />
        </View>
      </View>

      {sheet?.mode === "create" ? (
        <NameSheet onClose={() => setSheet(null)} onSave={(name, id) => actions.create(name, id)} />
      ) : sheet?.mode === "rename" ? (
        <NameSheet house={sheet.house} onClose={() => setSheet(null)} onSave={(name) => actions.rename(sheet.house.id, name)} />
      ) : sheet?.mode === "join" ? (
        <JoinSheet onClose={() => setSheet(null)} onJoin={actions.join} />
      ) : sheet?.mode === "invite" ? (
        <InviteSheet house={sheet.house} invite={sheet.invite} onClose={() => setSheet(null)} />
      ) : null}
    </Panel>
  );
}
