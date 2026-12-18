# Provas — etapa 1: banco

Data: 13/12/2026. Ramo `feat/provas`. Plano completo: documento "Arquitetura da página Provas" (16/11/2026).

Decisões do responsável usadas nesta etapa: login obrigatório para baixar e download liberado quando o
Google não tiver anúncio (`NO_FILL`). Filtros e conta Ad Manager seguem em aberto e não afetam o banco.

## O que a migração `20261213210238_teorema_exams.sql` cria

Somente acréscimos. Produtos, pedidos, acessos, licenças, perfis e buckets existentes não foram alterados.
As únicas mudanças em objetos existentes são duas listas de CHECK ampliadas (ações de auditoria e de limites)
e a função `teorema_consume_request`, que ganhou dois casos novos com o mesmo corpo.

| Objeto | Função |
| --- | --- |
| `public.exams` | Prova: endereço (`slug`), título, descrição, disciplina, ano/série, ano da prova, banca, estado, capa |
| `public.exam_files` | Versões do PDF; só uma atual por prova |
| `public.exam_uploads` | Reservas de envio de PDF e capa, mesmo contrato de `product_uploads` |
| `teorema_private.exam_unlocks` | Uma linha por anúncio iniciado; o `id` aleatório é o nonce de uso único |
| Bucket `teorema-provas` | Privado, 20 MB, só `application/pdf`; criado apenas se ausente |
| Política `teorema_exam_objects_guard` | Clientes nunca leem, listam ou gravam no bucket de provas |

Visitantes (`anon` e `authenticated`) leem somente provas `PUBLISHED` e somente as colunas públicas.
Estado, revisão, autor, arquivos, envios e desbloqueios não são legíveis por clientes.

## Funções (somente `service_role`, `security invoker`, `search_path` vazio)

| Função | Uso |
| --- | --- |
| `teorema_save_exam` | Admin cria ou edita, com `revision`. Endereço fixo depois da primeira publicação. |
| `teorema_set_exam_state` | Publicar (exige PDF validado; capa opcional), despublicar, arquivar. Idempotente por `operation_id`. |
| `teorema_reserve_exam_upload` / `teorema_finish_exam_upload` / `teorema_reject_exam_upload` | Envio de PDF (`exams/<prova>/<envio>.pdf` em `teorema-provas`) e capa (`exams/<prova>/<envio>.webp` em `teorema-covers`) |
| `teorema_start_exam_unlock` | Aluno confirmado abre sessão de anúncio; nova sessão da mesma prova encerra a anterior. Validade de 10 minutos. |
| `teorema_complete_exam_unlock` | Fecha a sessão uma única vez com `GRANTED` ou `NO_FILL`, no mínimo 5 s após o início, e devolve o arquivo atual para URL assinada |
| `teorema_exam_unlock_stats` | Contadores por prova para o admin, sem identificar alunos |

Limites novos em `teorema_consume_request`: `EXAM_UNLOCK` 30 e `EXAM_DOWNLOAD` 15 por conta a cada 15 minutos.
A janela respeita o máximo de 900 s já validado em `lib/request-limits.ts`.

Diferença em relação ao plano: em vez de três funções de desbloqueio (iniciar, conceder, consumir), há duas
(iniciar e concluir), e o desbloqueio tem só os estados `STARTED` e `USED` com o resultado em `outcome`.
Expirado é derivado de `expires_at`. A regra continua a mesma: um anúncio libera um download, uma vez.

## Limite assumido

O anúncio recompensado para web não tem verificação pelo servidor. A trava é deliberadamente leve: nonce de uso
único preso à conta e à prova, validade, espera mínima e limites por conta. Não impede quem chamar a API
diretamente; dificulta e fica visível nos contadores.

## Verificação

- `tests/exams-database.test.ts`: fluxo admin, auditoria, revisão concorrente, leitura pública restrita,
  tabelas e funções privadas, nonce de uso único, conta e prova erradas, espera mínima, expiração,
  despublicação, conta banida, contadores, limites novos e antigos, e o próprio `verify-exams.sql`.
- `supabase/verify-exams.sql`: dez verificações somente leitura; todas devem retornar zero.
- `scripts/provision-pdf-storage.mjs` passou a conferir também o bucket `teorema-provas`.

### Aplicação em 13/12/2026

- Migração aplicada ao projeto `urgzsaftoiebsjkgyhsg`; versão remota `20261213210238`, igual ao arquivo local.
- `verify-exams.sql` no projeto real: dez verificações com zero pendências.
- Dados preservados: perfis 4, produtos 10, pedidos 1, auditoria 31, limites 6, objetos 14 (antes e depois iguais).
- Advisors de segurança: apenas os dois avisos preexistentes; nenhum novo.
- `npm run typecheck`, `npm run lint`, `npm test` (190 aprovados) e `check-build-secrets` aprovados.
  O build local usou fontes simuladas e `--webpack`, porque o ambiente de trabalho não acessa o Google Fonts;
  o build oficial é o da Vercel.
- Nenhuma página, rota ou variável de ambiente nova. Nada muda para os alunos nesta etapa.
