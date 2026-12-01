# Atualizações a levar para o app do celular

O site já recebeu estas mudanças. Este documento diz o que falta fazer no app do celular (`mobile/`) para ele ficar igual.

O servidor é o mesmo para os dois, então as rotas e regras de dados já valem também para o celular. Falta só a parte das telas.

O app 1.3.0 instalado continua funcionando com o servidor novo: os campos novos são opcionais e o servidor preserva o que o app antigo não conhece.

Cada bloco abaixo corresponde a um PR do site. Ao terminar tudo, gerar a build **1.4.0** do APK.

---

## Bloco 1: compras parceladas (vínculo entre meses, "esta e as próximas", visão Parcelados)

### O que mudou no servidor (pronto)

**Campo novo no gasto: `installmentGroup` (texto).**
- É o id da compra, o mesmo em todas as parcelas, de todos os meses.
- Vem em `GET /api/data` e é aceito em `PUT /api/data` e `POST /api/expenses`.
- Se o cliente não mandar:
  - numa parcela 1, o servidor usa o próprio id do gasto;
  - numa parcela já existente, mantém o grupo que ela tinha (assim o app antigo não quebra o vínculo).

**Parcela nasce nos meses que já existem.**
- Salvar um mês (`PUT /api/data` ou `POST /api/expenses`) cria a parcela seguinte nos meses posteriores já criados.
- O número segue o calendário: dezembro 1/10 vira janeiro 2/10 e fevereiro 3/10, mesmo sem janeiro criado.
- A resposta do `PUT /api/data` traz `syncedMonths: ["2027-01", ...]`, os meses que ganharam parcela.

**Abrir um mês completa o que faltou.** `GET /api/data?month=` puxa as parcelas que faltam vindas dos meses anteriores.

**Parcela excluída não volta.** Excluir só uma parcela (ela sai do mês no `PUT /api/data`) fica registrado, e a sincronização não a recria.

**Rotas novas:**

| Rota | Corpo / query | Faz |
|---|---|---|
| `GET /api/installments` | — | `{ purchases: [{ group, description, category, paymentMethod, total, purchaseTotal, parcels: [{ id, month, number, value, paidAt, dueDate }] }] }` |
| `PUT /api/installments/:group` | `{ fromNumber, changes: { description?, value?, category?, paymentMethod?, note? } }` | aplica as mudanças da parcela `fromNumber` em diante; não mexe no pagamento; devolve `{ months }` |
| `DELETE /api/installments/:group?fromNumber=N` | — | apaga da parcela N em diante e impede que voltem; devolve `{ months }` |

### O que fazer no celular

1. **Lógica pura: já existe.** O arquivo `mobile/src/core/installments.js` tem as mesmas funções da web (`src/web/lib/installments.js`):
   - `buildInstallmentsView`, `summarizePurchase` e `projectInstallments` alimentam a tela Parcelados;
   - `installmentChanges(current, data)` diz se a edição precisa perguntar o escopo.

   Os testes já estão em `mobile/test/core.test.mjs`.

2. **Compra parcelada nova.** Em `EntryModal.jsx`, ao salvar um gasto novo com parcelas, mandar `installmentGroup` igual ao id gerado.
   - O servidor faria isso sozinho, mas mandar deixa a tela coerente antes da resposta.
   - Na web isso fica em `saveEntry`, em `meu-caixa.jsx`.

3. **Perguntar o escopo.** Ao salvar a edição de uma parcela que tem próximas, chamar `installmentChanges(atual, dados)`. Se vier algo:
   - abrir um ActionSheet com "Só esta parcela" / "Esta e as próximas" / "Cancelar";
   - "Só esta" salva como hoje;
   - "Esta e as próximas" salva o mês como hoje **e** chama `PUT /api/installments/:group` com `fromNumber = installmentNumber` e as `changes`.

4. **Excluir com escopo.** Excluir uma parcela com `installmentGroup` e `installmentNumber < installmentTotal` abre a mesma escolha.
   - "Esta e as próximas" tira do mês como hoje **e** chama `DELETE /api/installments/:group?fromNumber=N`.

5. **Cache.** O cache do celular é só leitura e nunca entra no autosave antes da versão da rede (`mobile/src/api/cache.js`), então uma parcela criada pelo servidor não é apagada.
   - Ainda assim, ao receber `syncedMonths` do `PUT /api/data` ou `months` das rotas de grupo, descartar o cache desses meses (`writeCache` / chave do mês) para o próximo `switchMonth` não mostrar o estado velho por um instante.

6. **Store** (`mobile/src/api/store.js`): adicionar
   - `loadInstallments()` → `GET /api/installments`;
   - `updateInstallmentsFrom(group, fromNumber, changes)` → `PUT`;
   - `deleteInstallmentsFrom(group, fromNumber)` → `DELETE`.

7. **Tela Parcelados** (`mobile/src/screens/ParceladosTab.jsx`, nova). A versão web de referência é `src/web/screens/Parcelados.jsx`.
   - **Aba:** em `mobile/src/ui/shell.jsx`, seção Lançamentos (`tabs: ["gastos", "ganhos", "parcelados"]`); mais uma opção no `Segmented` de `HomeScreen.jsx` (~linha 685) e um ramo no ternário das abas.
   - **Topo:**
     - "Comprometido nos próximos meses" (`view.committed`);
     - barras dos próximos 6 meses (`view.projection`), com o mês atual destacado;
     - filtro por forma de pagamento quando houver mais de uma.
   - **Lista "Em andamento", cada compra com:**
     - nome, chip "4 de 10" (`currentNumber` de `total`) e uma linha com forma, "R$ X por mês" e "termina em mar/27";
     - barra de progresso pagas/total;
     - à direita, "falta R$ Y" e "N parcelas".
   - **"Quitadas (n)":** recolhida.
   - **Toque numa compra:** vai para o mês da próxima parcela em aberto (`nextOpen.month`), aba Gastos.
   - **Carregar:** ao entrar na aba (`store.loadInstallments()`); mostrar esqueleto enquanto é `null` e estado vazio quando a lista vem vazia.

---

## Bloco 2: tag "Prioridade" no gasto

### O que mudou no servidor (pronto)

**Campo novo no gasto: `priority` (booleano).**
- Vem em `GET /api/data` e é aceito em `PUT /api/data` e `POST /api/expenses`.
- Vale só no mês: `createMonth` e as parcelas levadas aos meses seguintes nascem com `priority: false`.
- Se o `PUT /api/data` chegar sem o campo (app 1.3.0), o servidor mantém o valor que a linha tinha. Mandar `false` desmarca.

### O que fazer no celular

1. **Ordem: já feita.** `byOrderThenValue` em `mobile/src/core/gastos.js` põe a prioridade **ainda não paga** no topo do grupo, como na web (`src/web/lib/catalog.jsx`). Paga, ela volta à ordem normal. Teste em `mobile/test/core.test.mjs`.

2. **Linha do gasto** (`mobile/src/ui/Row.jsx`, bloco do título ~linha 42-51):
   - badge "Prioridade" com ícone de bandeira (lucide `Flag`), tom coral;
   - em tom neutro quando o gasto já foi pago.
   - Web: `ExpenseRow` em `src/web/screens/Gastos.jsx`.

3. **Menu "•••"** (`menuActions` em `GastosTab.jsx` ~linha 143): item "Marcar como prioridade" / "Tirar prioridade". O toggle troca `priority` no estado do mês e o autosave grava (web: `togglePriority` em `meu-caixa.jsx`).

4. **Filtro:** `ToggleChip` "Só prioridades" na faixa de filtros, ao lado de "Ocultar pagos".
   - É uma lente: não muda o total do topo.
   - No resumo, acrescentar "· N prioridades" quando houver pendentes.
   - Lógica dos filtros: `applyGastosFilters` em `mobile/src/core/gastos.js` (acrescentar `onlyPriority`).

5. **Formulário** (`EntryModal.jsx`, modo expense): um switch "Prioridade para pagar", com a dica "Fica no topo da categoria e da visão geral até ser pago. Vale só neste mês."
   - Enviar `priority` no objeto salvo.
   - Não entra em "esta e as próximas", porque prioridade é decisão de cada mês.

6. **Início, "Próximos 7 dias"** (`OverviewTab.jsx` e a lógica `buildUpcoming` em `mobile/src/core/upcoming.js`/`home.js`):
   - gastos com prioridade e não pagos entram mesmo sem vencimento ou vencendo depois da semana, e ficam no topo;
   - a linha mostra "Prioridade ·" em coral antes da categoria;
   - sem vencimento, a data aparece como "—".
   - Web: `UpcomingCard` em `meu-caixa.jsx`.

---

## Bloco 3: desejos realizados ficam no mês em que foram realizados

### Servidor

Nada mudou. A regra usa o `doneAt` que o desejo já tem.

### Regra

A aba Desejos passa a seguir o **mês aberto**:
- **Pendentes:** aparecem sempre.
- **Realizados:** aparecem só quando o mês aberto é o mês do `doneAt`, na seção "Realizados em <mês>", **aberta** por padrão. No mês seguinte saem da lista, porque já foram realizados.
- **"Ver todos os realizados":** link recolhido com o histórico dos outros meses, agrupado por mês, do mais recente para o mais antigo.
- **Marcar como realizado com um mês aberto:** `doneAt` recebe uma data **dentro desse mês**, para o item continuar visível onde foi marcado:
  - hoje, no mês corrente;
  - o último dia do mês, num mês passado;
  - o dia 1, num mês futuro.
- **Totais:** somam só os pendentes, como antes.
- **Mercado e Farmácia:** continuam globais, sem mudança.

### O que fazer no celular

1. **Lógica: já feita.** `wishesForMonth(items, month)` e `doneDateForMonth(month, today?)` ficam em `mobile/src/core/checklist.js` (espelho web: `src/web/lib/wishes.js`), com testes em `mobile/test/core.test.mjs`.
   - `wishesForMonth` devolve `{ pending, done, history: [{ month, items }], totalPending }`.
   - `done` já vem filtrado pelo mês.

2. **`ChecklistTab` com `kind="wish"`** (`mobile/src/screens/ChecklistTab.jsx`): receber `month` do `HomeScreen` e usar `wishesForMonth` no lugar de `splitChecklist`.
   - Seção "Realizados em <mês>" aberta por padrão (hoje começa fechada para desejos, ~linha 117).
   - Linha recolhida "Ver todos os realizados" com `history` menos o mês aberto, cada mês com um título (ex.: "Outubro de 2026").
   - Web de referência: `Desejos` em `src/web/screens/Listas.jsx`.

3. **Toggle** (`toggleListDone` no `HomeScreen`, ~linha 786): para desejos, usar `doneDateForMonth(month)` em vez de hoje.
   - Mercado e Farmácia continuam com hoje.
   - Web: `toggleWishDone` em `meu-caixa.jsx`.

4. **Estado vazio:** "Nenhum desejo cadastrado" só quando não há pendentes **e** o histórico está vazio.

---

## Bloco 4: cadastro de formas de pagamento

### O que mudou no servidor (pronto)

**Tabela nova `payment_methods`**, por conta: `id`, `name`, `kind` (`card` | `pix` | `debit` | `cash` | `other`), `lastDigits` e `archived`.
- **Migração única:** cada conta recebeu no cadastro as formas que já usava (gastos, saldos de cartão e fechamentos).
- **Conta que usava algum dos 4 cartões da antiga lista fixa:** recebeu os quatro.
- **Conta nova:** começa sem nada cadastrado. "Pix" continua fixo no app.

**`GET /api/payment-methods`** devolve `{ methods, registry }`:
- `methods` (lista de nomes, igual a antes, o que o app 1.3.0 lê) traz o cadastro ativo mais os nomes usados em gastos que não estão no cadastro. Os arquivados ficam de fora.
- `registry` traz o cadastro completo, com os arquivados.

**Rotas novas:**

| Rota | Corpo | Faz |
|---|---|---|
| `POST /api/payment-methods` | `{ name, kind?, lastDigits?, id? }` | cria e devolve `201 { id }`. Mesmo nome (sem diferenciar maiúsculas) já ativo dá **409**; arquivado volta a valer. |
| `PUT /api/payment-methods/:id` | `{ name?, kind?, lastDigits?, archived? }` | renomeia, troca o tipo ou o final, arquiva ou reativa. **Renomear troca o nome em todos os gastos, saldos de cartão e fechamentos da conta.** Nome repetido dá 409. |

### O que fazer no celular

1. **Lista fixa: já feita.** `PAYMENT_METHODS` em `mobile/src/core/catalog.js` virou só `["Pix"]`.
   - Os cartões passam a vir de `methods` do servidor, que o `HomeScreen` já carrega em `extraPaymentMethods` via `store.loadPaymentMethods`.
   - **Sem os passos abaixo, o app já mostra os cartões certos de cada conta.**

2. **Store** (`mobile/src/api/store.js`):
   - `loadPaymentRegistry()`: `GET`, lê `registry`;
   - `createPaymentMethod(body)`: `POST`;
   - `updatePaymentMethod(id, changes)`: `PUT`;
   - erros 409 mostram a mensagem do servidor.

3. **Configurações** (`SettingsTab.jsx`): bloco "Formas de pagamento" antes de "Celular". Referência web: `src/web/screens/PaymentMethodsPanel.jsx`.
   - **Lista das ativas:** ícone, nome, tipo ("Cartão de crédito", "Pix", "Débito / boleto", "Dinheiro", "Outra") e "· final 4821". Ações: Editar e Arquivar.
   - **Editar** (sheet): nome, tipo e final (só para cartão). Se o nome mudou, avisar: "O nome novo passa para todos os gastos, saldos e fechamentos que usam ‘X’."
   - **Adicionar:** nome e tipo (padrão Cartão de crédito).
   - **"Arquivadas (n)":** recolhida, com Reativar.
   - **Depois de renomear:** recarregar o mês aberto (`loadMonth`), cartões, fechamentos e as listas de formas. O nome mudou no servidor; não deixar o estado velho ir para o autosave.

4. **Formulário do gasto** (`EntryModal` → `SelectOrCreate` em `mobile/src/ui/fields.jsx`): quando a pessoa digita uma forma nova, salvar o gasto e chamar `createPaymentMethod({ name })`, depois recarregar as listas (web: `saveEntry` em `meu-caixa.jsx`). Ignorar o 409.

5. **Ícones:** na web, o ícone sai da marca no nome (`paymentMethodMeta` em `src/web/lib/catalog.jsx`: "pix", "nubank", "sams", "renner"), e não mais de nomes pessoais. Se o celular ganhar ícones de marca, usar a mesma regra.

---

<!-- Os próximos blocos (Prioridade, Desejos por mês, Cadastro de formas de pagamento) são acrescentados aqui conforme forem feitos no site. -->
