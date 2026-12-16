# Provas — etapa 3: página pública e desbloqueio (anúncio simulado)

Data: 15/12/2026. Ramo `feat/provas`. Depende das etapas 1 e 2. Nenhuma migração nova.

## Páginas

| Página | O que mostra |
| --- | --- |
| `/provas` | Provas publicadas, mais recentes primeiro, 12 por página, com filtros por disciplina, ano/série, banca e ano da prova (formulário simples, funciona sem JavaScript). Os filtros só listam valores que existem em provas publicadas. |
| `/provas/[slug]` | Capa (ou imagem padrão com a disciplina), dados da prova, descrição e o botão **Baixar PDF**. Sem conta conectada, o botão leva ao login e volta para a prova. |

As duas páginas leem com a chave pública: o banco só devolve provas publicadas e só as colunas públicas.
Com a flag `TEOREMA_EXAMS_ENABLED` desligada (Production, hoje), as duas respondem 404.

## Desbloqueio

1. **Baixar PDF** → `POST /api/exams/[id]/unlock` (conta confirmada, limite `EXAM_UNLOCK`) abre a sessão de anúncio.
2. A tela "Desbloqueie o arquivo" oferece **Ver anúncio para continuar** e **Agora não**, como no exemplo enviado pelo Anderson.
3. Nesta etapa o anúncio é **simulado**: uma contagem de 5 s no lugar do vídeo. Fechar antes do fim não libera nada.
4. Com a recompensa, o navegador espera o mínimo de 5 s exigido pelo banco e chama `POST /api/exams/[id]/download`
   (limite `EXAM_DOWNLOAD`). O servidor marca o desbloqueio como usado e devolve um link assinado de 60 s que baixa
   o arquivo com o nome `<endereco>.pdf`.
5. Um anúncio libera um download. Para baixar de novo, outro anúncio.

Teste do caso "Google sem anúncio": em Preview e no desenvolvimento local, `/provas/<endereco>?anuncio=sem-estoque`
simula a falta de anúncio e libera com `NO_FILL`. Esse parâmetro é ignorado em Production.

O contrato entre o botão e o anúncio está em `lib/rewarded-ad.ts`. A etapa 4 troca a simulação pelo Google Publisher Tag
sem mudar as rotas nem o banco.

## Outros ajustes

- `proxy.ts`: `/provas` e `/provas/*` passam a renovar a sessão, como `/materiais`.
- `next.config.mjs`: capas em `teorema-covers/exams/**` liberadas para `next/image`.
- `app/sitemap.ts`: inclui `/provas` e cada prova publicada só quando a indexação e a flag estão ligadas (hoje, nada muda).
- `lib/request-limits.ts`: tipos `EXAM_UNLOCK` e `EXAM_DOWNLOAD`, já criados no banco na etapa 1.

## Verificação

- `tests/exams-public.test.ts`: filtros e links, capas aceitas, espera mínima no navegador, contratos iguais à saída real
  das funções do banco, mensagem para cada falha (cedo demais, já usado, expirado, outra conta, conta não confirmada,
  prova indisponível), e checagem estática de que as rotas públicas autenticam, conferem a origem, gastam os limites
  certos e chamam só as funções de desbloqueio, e de que nenhuma página usa a chave de serviço.
- `npm run typecheck`, `npm run lint`, `npm test` (201 aprovados), build e `check-build-secrets` aprovados.

## Limites desta etapa

- O Preview não tem a chave de serviço do Supabase, então o botão **Baixar PDF** responde erro lá. A página e os
  filtros funcionam; o fluxo completo roda localmente (`npm run dev` com `.env.local`) ou em Production com a flag.
- Ainda não há provas publicadas no banco; a página mostra "Novas provas estão a caminho".
- Nenhum link para `/provas` foi adicionado à página inicial; isso fica para a ativação.
