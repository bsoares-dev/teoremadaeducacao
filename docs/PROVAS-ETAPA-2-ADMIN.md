# Provas — etapa 2: aba Provas no admin

Data: 15/12/2026. Ramo `feat/provas`. Depende da etapa 1 (`docs/PROVAS-ETAPA-1-BANCO.md`). Nenhuma migração nova.

## O que existe agora

O painel `/admin` ganha a aba **Provas**, separada de Produtos. Ela não tem preço, carrinho nem liberação por aluno:
o único controle de acesso é publicar ou não.

1. **Nova prova:** título, endereço (sugerido a partir do título), disciplina, ano/série, banca, ano da prova e descrição opcional.
2. **Enviar PDF:** mesmo fluxo dos produtos (URL de envio de uso único → `teorema-uploads` → validação no servidor → `teorema-provas`).
   O número de páginas é gravado. Um novo PDF vira nova versão; as anteriores ficam no histórico.
3. **Enviar capa (foto):** JPEG, PNG ou WebP, convertida em WebP pelo `sharp` e gravada em `teorema-covers/exams/...`. Opcional.
4. **Publicar / Despublicar / Arquivar:** publicar exige só o PDF validado. O endereço fica fixo depois da primeira publicação.
5. **Contadores na lista:** anúncios iniciados, concluídos, sem anúncio disponível e downloads, sem nenhum dado de aluno.
6. **Limpar envios expirados:** mesma regra dos produtos (48 h; só temporários e rejeitados; nada validado é apagado).

## Rotas (todas exigem sessão de administrador e passam por `examAdmin()`)

| Rota | Método | Função |
| --- | --- | --- |
| `/api/admin/exams` | GET | Lista paginada com contadores; `?archived=1` inclui arquivadas |
| `/api/admin/exams` | POST | Cria ou edita (`teorema_save_exam`, com `revision`) |
| `/api/admin/exams/[id]` | GET | Detalhe, versões e envios |
| `/api/admin/exams/[id]/state` | POST | Publicar, despublicar, arquivar (`operationId` idempotente) |
| `/api/admin/exams/[id]/uploads` | POST | Reserva envio de PDF ou capa; usa o limite `PRODUCT_UPLOAD` |
| `/api/admin/exams/[id]/uploads/[uploadId]` | POST | `finalize` (valida e grava) ou `cancel` |
| `/api/admin/exams/cleanup` | POST | Limpeza de envios com mais de 48 h |

## Flag `TEOREMA_EXAMS_ENABLED`

- **Production:** desligada enquanto a variável não existir. Ligar exige `TEOREMA_EXAMS_ENABLED=true` e autorização expressa.
- **Preview e desenvolvimento:** ligada por padrão; `false` desliga.
- Qualquer outro valor desliga em todos os ambientes.

A flag só esconde a aba e bloqueia as rotas. Quem é administrador continua sendo decidido pelo banco.

## Verificação

- `tests/exams-admin.test.ts`: formulário e limites iguais aos do banco, sugestão de endereço, chaves de arquivo iguais às
  exigidas pela migração, flag, contadores e uma checagem estática de que as seis rotas autenticam por `examAdmin()`,
  usam só funções de provas e nunca tocam em `teorema-pdfs`, `product_files` ou `product_uploads`.
- `npm run typecheck`, `npm run lint`, `npm test` (196 aprovados), build e `check-build-secrets` aprovados.
- O Preview da Vercel agora recebe as variáveis públicas do Supabase (autorizado em 15/12/2026), mas não a
  `SUPABASE_SERVICE_ROLE_KEY`. Por isso o `/admin` do Preview não consegue verificar administradores: a aba só funciona
  em Production (com a flag ligada) ou em ambiente local com a chave.
