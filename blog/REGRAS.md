# Regras editoriais do blog

Valem para quem escreve, para quem revisa e para a IA (`blog/rascunho.mjs` envia este arquivo como instrução).

1. **Sem recomendação de investimento.** Não sugerir compra ou venda, não dar preço-alvo e não prometer retorno. Recomendar investimento é atividade regulada pela CVM.
2. **Todo número tem fonte.** Se o número não está na fonte, ele não entra. Exemplo inventado para explicar uma conta precisa ser chamado de exemplo.
3. **Texto próprio.** Contar o fato com outras palavras. Não copiar frases da matéria; citação só com aspas e autoria, e curta.
4. **Fato separado de interpretação.** Não adivinhar causa, consequência ou intenção que a fonte não afirma.
5. **Linguagem simples.** Frases curtas. Explicar o termo técnico na primeira vez em que aparece.
6. **Útil para quem lê.** Dizer o que muda, ou não muda, no dia a dia da pessoa.
7. **Sem propaganda no texto.** O bloco no fim da página já apresenta o app.

## Antes de aceitar um PR

- Abrir cada fonte e conferir números, datas e nomes.
- Ler o texto inteiro na prévia da Vercel.
- Corrigir direto no arquivo do PR, ou fechar o PR para descartar.

## Campos de cada texto

| Campo | Valores |
|---|---|
| `titulo` | até 90 caracteres |
| `resumo` | até 200 caracteres |
| `categoria` | `organizacao-financeira` ou `mercado-de-acoes` |
| `formato` | `noticia` (exige fonte) ou `guia` |
| `data` | `AAAA-MM-DD`, igual à do nome do arquivo |
| `atualizado` | opcional, `AAAA-MM-DD` |
| `chamada` | bloco final: `orcamento`, `dividas`, `mercado` ou `geral` |
| `fontes` | lista de `titulo` e `url`; o texto só pode ter link para estas páginas ou para o próprio site |

## Fontes de notícias

Usadas pela rotina: Agência Brasil (economia) e Banco Central.

- Agência Brasil: o termo de uso autoriza reprodução jornalística com indicação da fonte e pede contato para fins comerciais. Por isso o blog não reproduz matérias: escreve texto próprio e cita a fonte.
- CVM: fora da rotina. Não oferece feed, e o site usa licença que não permite obras derivadas.
