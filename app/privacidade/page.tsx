import Link from "next/link";
import type { Metadata } from "next";
import { ArrowUp, ArrowUpRight } from "lucide-react";
import { publicPageMetadata } from "@/lib/seo";
import "./privacidade.css";

export const metadata: Metadata = publicPageMetadata("/privacidade", "Política de Privacidade | Teorema da Educação",
  "Como o Teorema da Educação coleta, usa, guarda e protege seus dados pessoais, conforme a LGPD.");

// Effective date of this version. Update it, and the history at the end, whenever the text changes.
const VERSION_DATE = "17 de dezembro de 2026";
const WHATSAPP = "https://wa.me/5548935011911?text=" + encodeURIComponent("Olá! Tenho uma solicitação sobre meus dados pessoais (LGPD).");

export default function PrivacyPage() {
  return <main className="materials-page privacy-page">
    <header className="materials-header">
      <Link className="materials-brand" href="/">Teorema <em>da Educação</em></Link>
      <Link className="materials-back" href="/">Voltar ao início <span><ArrowUpRight className="ui-icon" size={16} aria-hidden="true" /></span></Link>
    </header>

    <article className="privacy-content">
      <p className="eyebrow blue-text">Lei Geral de Proteção de Dados (Lei 13.709/2018)</p>
      <h1>Política de Privacidade</h1>
      <p className="privacy-lead">Esta política explica quais dados pessoais o Teorema da Educação coleta no site
        www.teoremadaeducacao.com.br, para que usa, com quem compartilha, por quanto tempo guarda e como você exerce
        seus direitos. Vigente desde {VERSION_DATE}.</p>

      <nav className="privacy-toc" aria-label="Seções desta política">
        <ol>
          <li><a href="#quem-somos">Quem somos</a></li><li><a href="#dados">Dados que coletamos e por quê</a></li>
          <li><a href="#cookies">Cookies</a></li><li><a href="#anuncios">Anúncios nas provas gratuitas</a></li>
          <li><a href="#compartilhamento">Com quem compartilhamos</a></li><li><a href="#internacional">Transferência internacional</a></li>
          <li><a href="#retencao">Por quanto tempo guardamos</a></li><li><a href="#seguranca">Segurança</a></li>
          <li><a href="#direitos">Seus direitos</a></li><li><a href="#alteracoes">Alterações</a></li>
        </ol>
      </nav>

      <section id="quem-somos">
        <h2>1. Quem somos</h2>
        <p>O Teorema da Educação é um projeto de preparação para concursos e processos seletivos na Educação em Santa
          Catarina, idealizado por Anderson Hirsch e Mariana Tiepo. Para esta política, o Teorema da Educação é o
          controlador dos dados pessoais tratados no site.</p>
        <p>Para qualquer assunto sobre seus dados, inclusive para exercer seus direitos, fale com a gente pelo{" "}
          <a href={WHATSAPP} target="_blank" rel="noopener noreferrer">WhatsApp oficial (48) 93501-1911</a>.</p>
      </section>

      <section id="dados">
        <h2>2. Dados que coletamos e por quê</h2>
        <div className="privacy-table" role="region" aria-label="Dados coletados" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Dados</th><th scope="col">Quando</th><th scope="col">Para quê</th><th scope="col">Base legal (LGPD, art. 7º)</th></tr></thead>
            <tbody>
              <tr><td>Nome completo, e-mail, CPF, telefone e senha (guardada de forma protegida, nunca em texto aberto)</td>
                <td>Ao criar sua conta</td><td>Criar e proteger sua conta, identificar você nas compras e falar com você sobre pedidos e acesso</td>
                <td>Execução de contrato (inciso V)</td></tr>
              <tr><td>Carrinho, pedidos, situação do pagamento e materiais liberados</td><td>Ao comprar materiais</td>
                <td>Processar o pedido, liberar o acesso e manter o histórico de compras</td><td>Execução de contrato (V) e obrigação legal (II)</td></tr>
              <tr><td>Nome, e-mail parcialmente oculto e um código de licença impressos no PDF comprado; registro de cada download</td>
                <td>Ao baixar um material pago</td><td>Identificar a licença de uso e coibir o compartilhamento não autorizado</td>
                <td>Execução de contrato (V) e legítimo interesse (IX)</td></tr>
              <tr><td>Registro de cada anúncio iniciado e de cada prova baixada, ligado apenas ao identificador da conta</td>
                <td>Ao baixar uma prova gratuita</td><td>Liberar um download por anúncio, evitar abusos e contar downloads</td>
                <td>Legítimo interesse (IX)</td></tr>
              <tr><td>Contadores de uso por conta e por período, dados técnicos de sessão</td><td>Ao usar áreas logadas</td>
                <td>Segurança, prevenção de fraude e de uso abusivo</td><td>Legítimo interesse (IX)</td></tr>
              <tr><td>Mensagens e telefone</td><td>Quando você fala com a gente pelo WhatsApp</td>
                <td>Responder dúvidas e combinar pedidos e pagamentos</td><td>Execução de contrato ou procedimentos preliminares (V)</td></tr>
            </tbody>
          </table>
        </div>
        <p>Não vendemos seus dados. Não usamos seu CPF para publicidade. Os dados da conta não são repassados ao Google
          nem a outros anunciantes.</p>
      </section>

      <section id="cookies">
        <h2>3. Cookies</h2>
        <p><strong>Cookies necessários.</strong> Usamos cookies próprios para manter você conectado e proteger sua
          sessão. Sem eles, o login e as áreas de aluno não funcionam, por isso não podem ser desligados no site.</p>
        <p><strong>Cookies de publicidade.</strong> Só aparecem na página de uma prova gratuita, e só depois que você
          clica em <em>Baixar PDF</em>: nesse momento o site carrega o serviço de anúncios do Google (veja a seção 4).
          Nenhuma outra página do site carrega serviços de publicidade.</p>
        <p>Você pode apagar ou bloquear cookies nas configurações do seu navegador. Se bloquear os cookies necessários,
          não será possível entrar na sua conta.</p>
      </section>

      <section id="anuncios">
        <h2>4. Anúncios nas provas gratuitas</h2>
        <p>As provas em PDF são gratuitas porque são liberadas depois de um anúncio rápido. Os anúncios são exibidos
          pelo Google Ad Manager, do Google. Quando você clica em <em>Baixar PDF</em>, o Google pode receber dados do seu
          navegador e do seu aparelho (como endereço IP, tipo de navegador, identificadores de cookies e a página
          visitada) e usar cookies para escolher, exibir e medir anúncios, inclusive anúncios personalizados.</p>
        <p>O Google trata esses dados conforme a própria política:{" "}
          <a href="https://policies.google.com/technologies/partner-sites?hl=pt-BR" target="_blank" rel="noopener noreferrer">como o
          Google usa informações de sites que usam seus serviços</a>. Você pode desativar a personalização de anúncios em{" "}
          <a href="https://myadcenter.google.com/?hl=pt-BR" target="_blank" rel="noopener noreferrer">Minha Central de Anúncios do Google</a>.
          Se preferir não ver anúncios, basta não iniciar o download.</p>
      </section>

      <section id="compartilhamento">
        <h2>5. Com quem compartilhamos</h2>
        <p>Compartilhamos dados apenas com empresas que nos ajudam a operar o site, na medida do necessário:</p>
        <ul>
          <li><strong>Supabase</strong>: banco de dados, contas de acesso e armazenamento dos arquivos.</li>
          <li><strong>Vercel</strong>: hospedagem e entrega do site.</li>
          <li><strong>Resend</strong>: envio de e-mails da conta, como confirmação de cadastro e recuperação de senha.</li>
          <li><strong>Google</strong>: anúncios nas provas gratuitas, como explicado na seção 4.</li>
          <li><strong>WhatsApp (Meta)</strong>: quando você escolhe falar com a gente por lá.</li>
        </ul>
        <p>Também podemos fornecer dados a autoridades quando a lei ou uma ordem judicial exigir.</p>
      </section>

      <section id="internacional">
        <h2>6. Transferência internacional</h2>
        <p>Alguns desses fornecedores guardam ou processam dados em servidores fora do Brasil, principalmente nos Estados
          Unidos. Essas transferências seguem o art. 33 da LGPD e as garantias contratuais oferecidas por cada fornecedor.</p>
      </section>

      <section id="retencao">
        <h2>7. Por quanto tempo guardamos</h2>
        <p>Guardamos os dados da conta enquanto ela estiver ativa. Pedidos, licenças e registros de download são
          guardados enquanto forem necessários para garantir seu acesso aos materiais, cumprir obrigações legais (como as
          fiscais) e defender direitos em eventual processo. Quando deixam de ser necessários, os dados são excluídos ou
          anonimizados.</p>
      </section>

      <section id="seguranca">
        <h2>8. Segurança</h2>
        <p>Adotamos medidas técnicas para proteger seus dados: conexão criptografada (HTTPS), controle de acesso no banco
          de dados para que cada aluno veja apenas os próprios dados, arquivos privados entregues por links temporários e
          limites contra uso abusivo. Nenhum sistema é totalmente imune a falhas; se ocorrer um incidente que possa trazer
          risco relevante, avisaremos você e a Autoridade Nacional de Proteção de Dados (ANPD), como manda a lei.</p>
      </section>

      <section id="direitos">
        <h2>9. Seus direitos</h2>
        <p>Pelo art. 18 da LGPD, você pode pedir a qualquer momento:</p>
        <ul>
          <li>confirmação de que tratamos seus dados e acesso a eles;</li>
          <li>correção de dados incompletos, inexatos ou desatualizados;</li>
          <li>anonimização, bloqueio ou eliminação de dados desnecessários ou tratados em desacordo com a lei;</li>
          <li>portabilidade dos dados a outro fornecedor;</li>
          <li>eliminação dos dados tratados com seu consentimento e revogação do consentimento;</li>
          <li>informação sobre com quem compartilhamos seus dados;</li>
          <li>oposição a um tratamento feito com base em legítimo interesse, quando houver descumprimento da lei.</li>
        </ul>
        <p>Para exercer qualquer direito, fale com a gente pelo{" "}
          <a href={WHATSAPP} target="_blank" rel="noopener noreferrer">WhatsApp oficial</a>. Podemos pedir uma confirmação
          de identidade antes de atender, para proteger sua conta. Você também pode registrar reclamação na{" "}
          <a href="https://www.gov.br/anpd/pt-br" target="_blank" rel="noopener noreferrer">ANPD</a>.</p>
      </section>

      <section id="alteracoes">
        <h2>10. Alterações nesta política</h2>
        <p>Podemos atualizar esta política para refletir mudanças no site ou na lei. A data no início indica a versão
          vigente. Mudanças relevantes serão avisadas no site.</p>
        <p className="privacy-history">Histórico: {VERSION_DATE}, primeira versão publicada (inclui anúncios nas provas gratuitas).</p>
      </section>
    </article>

    <footer className="materials-footer">
      <span>© 2026 Teorema da Educação</span>
      <span>Feito com propósito.</span>
      <Link href="/">Voltar ao início <ArrowUp className="ui-icon" size={14} aria-hidden="true" /></Link>
    </footer>
  </main>;
}
