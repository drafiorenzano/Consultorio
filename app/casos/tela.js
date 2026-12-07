// Casos do site: fotos de antes e depois que aparecem na página de casos do
// site público. Ela monta o caso sozinha (paciente, texto e fotos); o
// navegador reduz cada foto, grava "Dra. ... · CRO-SP ..." no canto e regrava
// em JPEG (sai a localização e os dados da câmera), manda direto para o
// Storage por links de envio da API e grava pela mesma regra do banco
// (mcp_salvar_caso_site). Nada se apaga: tirar do site é um registro novo.

import { abrirImagem, subir } from "../anexos.js";
import { campoPaciente, ligarPaciente } from "../lancar.js";
import { abrirJanela, api, avisar, conteudo, depoisDeMostrar, fecharJanela, gravar, podeLancar } from "../nucleo.js";
import { dataCurta, html } from "../base.js";
import {
  LEMBRETES_CFO,
  marcaDagua,
  MAX_FOTOS,
  medidas,
  montarCaso,
  ordenarFotos,
  problemasDoCaso,
  PROCEDIMENTOS,
  QUALIDADE_JPEG,
  rotuloSituacao,
} from "./regras.js";

const ASSINATURA_PADRAO = "Dra. Andressa Fiorenzano · CRO-SP 175419";

// ------------------------------------------------------------------
// Foto: girar, reduzir, assinar e regravar em JPEG
// ------------------------------------------------------------------
async function prepararFoto(arquivo, assinatura) {
  if (!String(arquivo.type || "image/").startsWith("image/")) throw new Error("Escolha uma foto.");
  let imagem;
  try {
    imagem = await abrirImagem(arquivo);
  } catch (_) {
    throw new Error("Não consegui abrir essa foto. Tente outra ou mande em JPG.");
  }
  const { largura, altura } = medidas(imagem.width, imagem.height);
  const tela = document.createElement("canvas");
  tela.width = largura;
  tela.height = altura;
  const ctx = tela.getContext("2d");
  ctx.drawImage(imagem, 0, 0, largura, altura);
  imagem.close?.();
  const m = marcaDagua(assinatura, largura, altura);
  if (m) {
    ctx.font = `400 ${m.fonte}px Outfit, system-ui, sans-serif`;
    const w = Math.ceil(ctx.measureText(m.texto).width);
    const x = largura - m.margem - w;
    const y = altura - m.margem;
    ctx.fillStyle = "rgba(20, 28, 24, 0.42)";
    ctx.fillRect(x - m.folga, y - m.fonte - m.folga * 0.6, w + m.folga * 2, m.fonte + m.folga * 1.6);
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(m.texto, x, y - m.folga * 0.15);
  }
  const blob = await new Promise((ok) => tela.toBlob(ok, "image/jpeg", QUALIDADE_JPEG));
  if (!blob) throw new Error("Não consegui preparar a foto. Tente de novo.");
  return { blob, largura, altura, tamanho: blob.size, url: URL.createObjectURL(blob) };
}

// ------------------------------------------------------------------
// Lista
// ------------------------------------------------------------------
function itemCaso(c) {
  const s = rotuloSituacao(c, (d) => dataCurta(d));
  const antes = (c.fotos ?? []).find((f) => f.tipo === "antes");
  const depois = (c.fotos ?? []).find((f) => f.tipo === "depois");
  const mini = (f, rotulo) =>
    f?.link
      ? html`
        <a class="caso-mini" href="${f.link}" target="_blank"
          rel="noopener"><img src="${f
            .link}" alt="${rotulo}" loading="lazy"><span>${rotulo}</span></a>
      `
      : html`<span class="caso-mini"><span>${rotulo}</span></span>`;
  return html`
    <li class="caso">
      <div class="caso-fotos">${mini(antes, "Antes")}${mini(depois, "Depois")}</div>
      <div class="caso-texto">
        <div class="linha caso-topo"><span class="forte">${c.titulo}</span><span class="etiqueta ${s.cor}">${s
          .texto}</span></div>
        <div class="suave pequeno">${[c.procedimento, c.paciente, `${(c.fotos ?? []).length} fotos`].filter(Boolean)
          .join(" · ")}</div>
        ${c.descricao ? html`<p class="pequeno caso-descricao">${c.descricao}</p>` : ""}
        ${c.motivo ? html`<p class="suave pequeno caso-descricao">Motivo: ${c.motivo}</p>` : ""}
        ${podeLancar()
          ? html`<div class="botoes caso-botoes">${
            c.situacao === "publicado"
              ? html`<button type="button" class="botao" data-tirar="${c.id}">Tirar do site</button>`
              : c.autorizacao_revogada
              ? ""
              : html`<button type="button" class="botao botao-principal" data-publicar="${c.id}">Publicar no site</button>`
          }</div>`
          : ""}
      </div>
    </li>
  `;
}

export async function telaCasos(sub) {
  if (sub === "novo" && podeLancar()) return telaNovoCaso();
  const d = await api("casos_site");
  if (!d) return html`<p class="vazio">Casos do site ainda não disponíveis.</p>`;
  const casos = d.casos ?? [];
  depoisDeMostrar.push(() => ligarLista(casos));
  return html`
    <div class="cabecalho">
      <div>
        <h1>Casos do site</h1>
        <p>Antes e depois que aparecem na página de casos do site. ${d.no_site
          ? `${d.no_site} ${d.no_site === 1 ? "caso no site" : "casos no site"}.`
          : "A página só aparece no site quando houver o primeiro caso."}</p>
      </div>
      <div class="botoes">
        ${d.pagina && d.no_site
          ? html`<a class="botao" href="${d.pagina}" target="_blank" rel="noopener">Ver no site</a>`
          : ""}
        ${podeLancar() ? html`<a class="botao botao-principal" href="#/casos/novo">+ Novo caso</a>` : ""}
      </div>
    </div>
    <section class="cartao">
      ${casos.length ? html`<ul class="casos">${casos.map(itemCaso)}</ul>` : html`
        <p
          class="vazio">Nenhum caso ainda. Toque em “Novo caso”, escolha o paciente, a foto de antes e a de depois, e publique. O nome do paciente nunca aparece no site.</p>
      `}
    </section>
    ${lembretes()}
  `;
}

const lembretes = () =>
  html`
    <details class="cartao caso-regras">
      <summary><span class="forte">Regras do CFO para antes e depois</span> <span class="suave pequeno">(Res. 196/2019)</span></summary>
      <ul class="lista-avisos pequeno">${LEMBRETES_CFO.map((l) => html`<li>${l}</li>`)}</ul>
      <p
        class="suave pequeno">As fotos saem com “${ASSINATURA_PADRAO}” no canto, como pede o CRO-SP. Se o paciente pedir para tirar, use “Tirar do site” e marque que ele retirou a autorização: o caso não volta mais.</p>
    </details>
  `;

function ligarLista(casos) {
  const raiz = conteudo();
  raiz.querySelectorAll("[data-publicar]").forEach((b) =>
    b.addEventListener("click", async () => {
      const c = casos.find((x) => x.id === b.dataset.publicar);
      if (!c) return;
      b.disabled = true;
      try {
        const r = await gravar("publicar_caso", {
          caso_id: c.id,
          texto_original: `Pelo site: publicou o caso "${c.titulo}"`,
        });
        avisar(r?.mensagem ?? "Publicado.");
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      } catch (e) {
        avisar(e.message, "erro");
        b.disabled = false;
      }
    })
  );
  raiz.querySelectorAll("[data-tirar]").forEach((b) =>
    b.addEventListener("click", () => {
      const c = casos.find((x) => x.id === b.dataset.tirar);
      if (c) tirarDoSite(c);
    })
  );
}

function tirarDoSite(caso) {
  const janela = abrirJanela(
    html`
      <h2>Tirar do site</h2>
      <form id="form-tirar" class="formulario" novalidate>
        <p><strong>${caso.titulo}</strong></p>
        <p class="suave pequeno">O caso sai da página do site em até 5 minutos. As fotos continuam guardadas aqui.</p>
        <div class="campo"><label for="motivo">Motivo (opcional)</label>
          <input id="motivo" name="motivo" class="busca" maxlength="300" placeholder="Ex.: trocar as fotos"></div>
        <label class="orc-check">
          <input type="checkbox" name="revogada">
          <span>O paciente retirou a autorização de uso de imagem
            <em>O caso não volta mais para o site.</em></span>
        </label>
        <p class="form-erro erro-caixa pequeno" hidden></p>
      </form>
    `,
    {
      titulo: "Tirar do site",
      rodape: html`
        <div class="botoes janela-rodape">
          <button type="button" class="botao" data-fechar>Cancelar</button>
          <button type="submit" class="botao botao-principal" form="form-tirar">Tirar do site</button>
        </div>
      `,
    },
  );
  janela.querySelector("#form-tirar").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const motivo = String(f.get("motivo") ?? "").trim();
    const erro = janela.querySelector(".form-erro");
    if (motivo && motivo.length < 3) {
      erro.textContent = "Escreva o motivo com pelo menos 3 letras, ou deixe em branco.";
      erro.hidden = false;
      return;
    }
    try {
      const r = await gravar("retirar_caso", {
        caso_id: caso.id,
        motivo: motivo || null,
        autorizacao_revogada: f.get("revogada") === "on",
        texto_original: `Pelo site: tirou do site o caso "${caso.titulo}"${motivo ? `: ${motivo}` : ""}`,
      });
      fecharJanela();
      avisar(r?.mensagem ?? "Saiu do site.");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
    }
  });
}

// ------------------------------------------------------------------
// Novo caso
// ------------------------------------------------------------------
async function telaNovoCaso() {
  // a assinatura da foto vem dos dados do consultório (nome e CRO)
  const d = await api("casos_site").catch(() => null);
  const assinatura = d?.assinatura || ASSINATURA_PADRAO;
  depoisDeMostrar.push(() => ligarNovo(assinatura));
  const blocoFotos = (tipo, titulo, dica) =>
    html`
      <section class="orc-bloco">
        <h2>${titulo}</h2>
        <label class="caso-escolher botao" for="fotos-${tipo}">+ Escolher ${tipo === "antes"
          ? "foto de antes"
          : "foto de depois"}</label>
        <input id="fotos-${tipo}" class="visualmente-oculto" type="file" accept="image/*" multiple
          data-tipo="${tipo}">
        <p class="suave pequeno orc-dica">${dica}</p>
        <ul class="caso-previas" data-lista="${tipo}"></ul>
      </section>
    `;
  return html`
    <p style="margin:0 0 10px"><a class="suave pequeno" href="#/casos">‹ Casos do site</a></p>
    <div class="cabecalho">
      <div>
        <h1>Novo caso</h1>
        <p>Antes e depois para a página de casos do site. O paciente nunca aparece pelo nome.</p>
      </div>
    </div>
    <form id="caso-form" class="cartao orc-form formulario caso-form" novalidate autocomplete="off">
      <section class="orc-bloco">
        <h2>Paciente</h2>
        ${campoPaciente(null)}
        <p class="suave pequeno orc-dica">Só para guardar a autorização junto da ficha. Não vai para o site.</p>
      </section>

      <section class="orc-bloco">
        <h2>Texto do site</h2>
        <div class="campo"><label for="caso-titulo">Título</label>
          <input id="caso-titulo" name="titulo" class="busca" maxlength="80" placeholder="Ex.: Implante unitário no dente da frente"></div>
        <div class="campo"><label for="caso-procedimento">Procedimento</label>
          <input id="caso-procedimento" name="procedimento" class="busca" maxlength="40" list="caso-procedimentos" placeholder="Ex.: Implante">
          <datalist id="caso-procedimentos">${PROCEDIMENTOS.map((p) => html`<option value="${p}">`)}</datalist></div>
        <div class="campo"><label for="caso-descricao">Descrição (opcional)</label>
          <textarea id="caso-descricao" name="descricao" class="busca" rows="3" maxlength="600"
            placeholder="Ex.: Perda de um dente da frente. Implante com coroa de cerâmica, resultado após 4 meses."></textarea></div>
      </section>

      ${blocoFotos("antes", "Foto de antes", "A do diagnóstico, antes de começar.")}
      ${blocoFotos("depois", "Foto de depois", "A do resultado final. Nada durante o tratamento.")}
      <p
        class="suave pequeno orc-dica">Até ${MAX_FOTOS} fotos no total. Cada foto sai reduzida, sem a localização do celular, e com “${assinatura}” no canto.</p>

      <section class="orc-bloco">
        <h2>Autorização</h2>
        <label class="orc-check">
          <input type="checkbox" name="autorizacao">
          <span>O paciente assinou a autorização de uso de imagem para o site
            <em>Obrigatório. Guarde o termo assinado na ficha do paciente (aba Exames, tipo Documento).</em></span>
        </label>
        <label class="orc-check">
          <input type="checkbox" name="aparece_rosto">
          <span>Alguma foto mostra o rosto do paciente
            <em>Só se a autorização permitir. Sem rosto, o paciente não é reconhecido.</em></span>
        </label>
        <label class="orc-check" data-rosto hidden>
          <input type="checkbox" name="autoriza_rosto">
          <span>A autorização assinada permite mostrar o rosto</span>
        </label>
        <label class="orc-check">
          <input type="checkbox" name="publicar" checked>
          <span>Publicar no site agora
            <em>Desmarcado, fica guardado aqui e você publica depois.</em></span>
        </label>
      </section>

      ${lembretes()}

      <p class="form-erro erro-caixa pequeno" hidden></p>
      <div class="botoes orc-acoes">
        <button type="submit" class="botao botao-principal" id="caso-salvar">Publicar caso</button>
        <a class="botao-link" href="#/casos">Cancelar</a>
      </div>
    </form>
  `;
}

function ligarNovo(assinatura) {
  const form = conteudo().querySelector("#caso-form");
  if (!form) return;
  let paciente = null;
  /** Fotos já preparadas: {id, tipo, blob, largura, altura, tamanho, url, legenda} */
  let fotos = [];
  let preparando = 0;
  let enviando = false;
  const erro = form.querySelector(".form-erro");
  const botao = form.querySelector("#caso-salvar");
  const mostrarErro = (t) => {
    erro.textContent = t ?? "";
    erro.hidden = !t;
    if (t) erro.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const rotuloBotao = () => (form.elements.publicar.checked ? "Publicar caso" : "Guardar sem publicar");
  const atualizarBotao = () => {
    if (!enviando) botao.textContent = preparando ? "Preparando fotos…" : rotuloBotao();
    botao.disabled = enviando || preparando > 0;
  };

  ligarPaciente(form, (p) => (paciente = p));
  form.elements.publicar.addEventListener("change", atualizarBotao);
  form.elements.aparece_rosto.addEventListener("change", () => {
    form.querySelector("[data-rosto]").hidden = !form.elements.aparece_rosto.checked;
  });

  const desenhar = (tipo) => {
    const lista = form.querySelector(`[data-lista="${tipo}"]`);
    lista.innerHTML = String(html`${
      fotos.filter((f) => f.tipo === tipo).map((f) =>
        html`
          <li class="caso-previa" data-id="${f.id}">
            <img src="${f.url}" alt="Foto de ${tipo}">
            <input class="busca" maxlength="120" placeholder="Legenda (opcional)" value="${f.legenda ??
              ""}" data-legenda="${f
              .id}">
            <button type="button" class="orc-item-remover" aria-label="Tirar esta foto" data-remover="${f
              .id}">×</button>
          </li>
        `
      )
    }`);
  };
  form.addEventListener("input", (e) => {
    const id = e.target.dataset?.legenda;
    if (id) {
      const f = fotos.find((x) => x.id === id);
      if (f) f.legenda = e.target.value;
    }
  });
  form.addEventListener("click", (e) => {
    const id = e.target.closest("[data-remover]")?.dataset.remover;
    if (!id) return;
    const f = fotos.find((x) => x.id === id);
    if (!f) return;
    URL.revokeObjectURL(f.url);
    fotos = fotos.filter((x) => x.id !== id);
    desenhar(f.tipo);
  });

  form.querySelectorAll("input[type=file]").forEach((entrada) =>
    entrada.addEventListener("change", async () => {
      const tipo = entrada.dataset.tipo;
      const escolhidas = [...(entrada.files ?? [])];
      entrada.value = "";
      if (!escolhidas.length) return;
      if (fotos.length + escolhidas.length > MAX_FOTOS) {
        return mostrarErro(`No máximo ${MAX_FOTOS} fotos por caso.`);
      }
      mostrarErro("");
      preparando += escolhidas.length;
      atualizarBotao();
      for (const arquivo of escolhidas) {
        try {
          const p = await prepararFoto(arquivo, assinatura);
          if (!form.isConnected) return URL.revokeObjectURL(p.url);
          fotos.push({ id: crypto.randomUUID(), tipo, legenda: "", ...p });
          desenhar(tipo);
        } catch (e) {
          mostrarErro(e.message);
        } finally {
          preparando -= 1;
          atualizarBotao();
        }
      }
    })
  );

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (enviando || preparando) return;
    const el = form.elements;
    const estado = {
      paciente,
      titulo: el.titulo.value,
      procedimento: el.procedimento.value,
      descricao: el.descricao.value,
      fotos: ordenarFotos(fotos),
      autorizacao: el.autorizacao.checked,
      aparece_rosto: el.aparece_rosto.checked,
      autoriza_rosto: el.autoriza_rosto.checked,
    };
    const problemas = problemasDoCaso(estado);
    if (problemas.length) return mostrarErro(problemas.join(" "));
    mostrarErro("");
    enviando = true;
    atualizarBotao();
    try {
      botao.textContent = "Preparando o envio…";
      const envio = await api("caso_envio", { tamanhos: estado.fotos.map((f) => f.tamanho) });
      if (!envio?.fotos?.length) throw new Error("O envio de fotos não está disponível agora.");
      for (const [i, f] of estado.fotos.entries()) {
        botao.textContent = `Enviando foto ${i + 1} de ${estado.fotos.length}…`;
        await subir(envio.fotos[i].url, new File([f.blob], `foto-${i + 1}.jpg`, { type: "image/jpeg" }));
      }
      botao.textContent = "Gravando…";
      const r = await gravar("caso_site", montarCaso(estado, envio, el.publicar.checked));
      fotos.forEach((f) => URL.revokeObjectURL(f.url));
      fotos = [];
      const avisos = (r?.avisos ?? []).filter(Boolean);
      avisar([r?.mensagem ?? "Caso gravado.", ...avisos].join(" "));
      location.hash = "#/casos";
    } catch (e) {
      mostrarErro(e.message);
    } finally {
      enviando = false;
      if (botao.isConnected) atualizarBotao();
    }
  });
}
