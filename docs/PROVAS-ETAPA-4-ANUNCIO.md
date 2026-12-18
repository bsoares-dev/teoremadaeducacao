# Provas — etapa 4: anúncio recompensado do Google

Data: 17/12/2026. Ramo `feat/provas`. Depende das etapas 1 a 3. Nenhuma migração nova.

## O que mudou

O botão **Baixar PDF** passa a usar o anúncio recompensado para web do Google Ad Manager, carregado pelo
Google Publisher Tag (`gpt.js`). O fluxo é o mesmo da etapa 3; só a fonte do anúncio mudou:

1. O site pede um anúncio ao Google (até 10 s).
2. Se houver anúncio, aparece a nossa tela "Desbloqueie o arquivo" com **Ver anúncio para continuar** e **Agora não**.
3. **Ver anúncio** abre o anúncio do Google em tela cheia. Quando o Google concede a recompensa e o aluno fecha o
   anúncio, o download é liberado (`GRANTED`).
4. Fechar antes da recompensa ou clicar em **Agora não** não libera nada.
5. Sem anúncio (sem estoque, página ou aparelho não elegível, bloqueador de anúncios, sem resposta em 10 s), o download
   é liberado como `NO_FILL`, conforme a decisão de 13/12/2026. Os contadores do admin mostram quantos foram assim.

O código do anúncio está em `lib/gpt-rewarded.ts`; a escolha do modo, em `lib/rewarded-ad.ts`.

## Qual anúncio aparece em cada ambiente

| Ambiente | `TEOREMA_REWARDED_AD_UNIT` | Resultado |
| --- | --- | --- |
| Production | definido (ex.: `/1234567/teorema/provas`) | Anúncio real do bloco configurado |
| Production | ausente ou inválido | Nenhum anúncio; download liberado como `NO_FILL` |
| Preview e local | ausente | Bloco de teste público do Google (`/22639388115/rewarded_web_example`), só anúncios de teste |
| Preview e local | `?anuncio=simulado` / `?anuncio=sem-estoque` | Simulação da etapa 3 / caso sem anúncio |

O bloco de teste do Google nunca é usado em Production, para não gerar impressões inválidas.
O `gpt.js` só é carregado na página de uma prova e só para quem está logado; a lista `/provas` e o resto do site
não carregam nada do Google.

## Política de segurança (CSP)

O Google só dá suporte ao `gpt.js` com CSP estrita baseada em nonce, porque os domínios de anúncio mudam com o tempo.
Por isso:

- **`/provas/<endereço>`** recebe, em `proxy.ts`, uma CSP nova a cada requisição: scripts só com o nonce da
  requisição (`'strict-dynamic'`), e quadros, imagens, mídia e conexões de anúncio liberados para `https:`.
  `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` e `form-action 'self'` continuam iguais.
- **Todas as outras páginas** continuam com a CSP estática de antes, sem nenhuma mudança.
- Cada página recebe uma única CSP (conferido localmente para `/`, `/provas`, `/provas/<endereço>` e `/materiais`).

Essa abertura é o custo de exibir anúncios e fica restrita às páginas de prova.

## Antes de ligar em Production

1. Conta no Google Ad Manager (há versão gratuita) e um bloco de anúncio recompensado para web.
2. Domínio final publicado e aprovado pelo Google.
3. Política de privacidade e aviso de cookies atualizados (LGPD), citando o Google como parceiro de publicidade.
4. Criar em Production, com autorização: `TEOREMA_REWARDED_AD_UNIT=<caminho do bloco>` e `TEOREMA_EXAMS_ENABLED=true`.

## Verificação

- `tests/exams-ads.test.ts`: modo do anúncio por ambiente (bloco de teste nunca em Production, chaves de teste
  ignoradas em Production), todos os desfechos do anúncio (concedido, fechado antes, recusado, sem estoque,
  página não elegível, sobreposição recusada, script bloqueado), limpeza de ouvintes e do bloco, CSP por página
  e carregamento do `gpt.js` só na página da prova, só para alunos logados e com nonce.
- `npm run typecheck`, `npm run lint`, `npm test` (205 aprovados), build e `check-build-secrets` aprovados.

## Limites

- A web não tem verificação da recompensa pelo servidor; continuam valendo as travas da etapa 1.
- Ainda não foi possível ver o anúncio de teste rodando: o Preview não tem a chave de serviço do Supabase (o botão
  responde erro antes de pedir o anúncio) e o ambiente de trabalho não alcança o Google. O teste completo é local
  (`npm run dev`) ou em Production após a ativação.

## Atualização de 17/12/2026: carregamento sob clique e política de privacidade

- O `gpt.js` deixou de carregar com a página: ele é injetado só quando o aluno logado clica em **Baixar PDF**, com o
  nonce da requisição. Até esse clique, nenhuma página do site faz contato com o Google.
- Ao lado do botão, um aviso curto diz que o anúncio é exibido pelo Google, que pode usar cookies, com link para a
  seção de anúncios da política.
- Nova página pública **`/privacidade`** (Política de Privacidade, LGPD): controlador e contato, dados coletados com
  finalidade e base legal, cookies, anúncios do Google, operadores (Supabase, Vercel, Resend, Google, WhatsApp),
  transferência internacional, retenção, segurança, direitos do titular e histórico de versões. Link no rodapé da
  página inicial, de `/materiais`, de `/provas` e da página de cada prova, e aviso no cadastro.
- Faltam na política, por não constarem do projeto: razão social ou nome do responsável legal, CNPJ ou CPF do
  controlador e um e-mail para pedidos de titulares. O texto não substitui revisão jurídica.
