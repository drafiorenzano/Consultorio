// Casos do site (antes e depois): regras puras do formulário, sem navegador
// nem API, para testar (tests/casos_site_test.ts). As regras de verdade ficam
// no banco (mcp_salvar_caso_site); aqui só o aviso rápido antes de enviar.

/** Lado maior da foto que vai para o site (px). */
export const LADO_MAXIMO = 1600;
export const MAX_FOTOS = 8;
export const LIMITE_FOTO = 5 * 1024 * 1024;
export const QUALIDADE_JPEG = 0.86;

/** Sugestões do campo "Procedimento" (ela pode escrever outro). */
export const PROCEDIMENTOS = [
  "Implante",
  "Prótese sobre implante",
  "Protocolo",
  "Coroa",
  "Restauração",
  "Clareamento",
  "Limpeza",
  "Extração",
];

/** Lembretes do CFO (Res. 196/2019) mostrados no formulário. */
export const LEMBRETES_CFO = [
  "Só a foto do diagnóstico (antes) e a do resultado final (depois). Nada durante o tratamento.",
  "Só casos seus, com a autorização de uso de imagem assinada pelo paciente.",
  "Sem o rosto, a não ser que a autorização permita. Sem nome ou dado do paciente no texto.",
  "Sem marca de produto, equipamento ou instrumental aparecendo na foto.",
  "Sem preço, desconto, parcelas ou promoção. Sem promessa de resultado.",
];

/** Tamanho final da foto: reduz para caber em LADO_MAXIMO, nunca aumenta. */
export function medidas(largura, altura, lado = LADO_MAXIMO) {
  const l = Math.max(1, Math.round(Number(largura) || 0));
  const a = Math.max(1, Math.round(Number(altura) || 0));
  const escala = Math.min(1, lado / Math.max(l, a));
  return { largura: Math.max(1, Math.round(l * escala)), altura: Math.max(1, Math.round(a * escala)) };
}

/**
 * Onde e de que tamanho vai "Dra. ... · CRO-SP ..." no canto da foto:
 * discreto (uns 2% da largura), com uma faixa escura translúcida para ler em
 * qualquer fundo.
 */
export function marcaDagua(assinatura, largura, altura) {
  const texto = String(assinatura ?? "").trim();
  if (!texto) return null;
  const menor = Math.min(largura, altura);
  const fonte = Math.max(12, Math.round(menor * 0.026));
  const margem = Math.round(fonte * 0.9);
  const folga = Math.round(fonte * 0.45);
  return { texto, fonte, margem, folga };
}

const normalizar = (t) =>
  String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const COMERCIAL =
  /(^|[^a-z])(reais|desconto|descontos|promocao|promocoes|promocional|gratis|gratuito|gratuita|parcela|parcelas|parcelado)([^a-z]|$)/;

/** Texto com preço, desconto ou promoção (o banco recusa do mesmo jeito). */
export function textoComercial(texto) {
  return /R\$/.test(String(texto ?? "")) || COMERCIAL.test(normalizar(texto));
}

/** Parte do nome do paciente que aparece no texto (o banco confere de novo). */
export function nomeNoTexto(texto, nomePaciente) {
  const alvo = ` ${normalizar(texto).replace(/[^a-z0-9]+/g, " ")} `;
  const partes = normalizar(nomePaciente).split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 3 && !["das", "dos", "del", "der", "den", "van", "von"].includes(p));
  return partes.find((p) => alvo.includes(` ${p} `)) ?? null;
}

/**
 * O que falta ou está errado no formulário (lista vazia = pode enviar).
 * estado: {paciente: {id, nome}|null, titulo, procedimento, descricao,
 *          fotos: [{tipo, legenda, tamanho}], autorizacao, aparece_rosto, autoriza_rosto}
 */
export function problemasDoCaso(estado) {
  const e = estado ?? {};
  const p = [];
  const titulo = String(e.titulo ?? "").trim();
  const fotos = Array.isArray(e.fotos) ? e.fotos : [];
  if (!e.paciente?.id) p.push("Escolha o paciente do caso (ele não aparece no site).");
  if (titulo.length < 3 || titulo.length > 80) p.push("Escreva um título de 3 a 80 letras.");
  if (String(e.procedimento ?? "").trim().length > 40) p.push("O procedimento pode ter no máximo 40 letras.");
  if (String(e.descricao ?? "").trim().length > 600) p.push("A descrição pode ter no máximo 600 letras.");
  if (!fotos.some((f) => f.tipo === "antes")) p.push("Escolha a foto de antes (diagnóstico).");
  if (!fotos.some((f) => f.tipo === "depois")) p.push("Escolha a foto de depois (resultado final).");
  if (fotos.length > MAX_FOTOS) p.push(`No máximo ${MAX_FOTOS} fotos por caso.`);
  if (fotos.some((f) => !(f.tamanho > 0) || f.tamanho > LIMITE_FOTO)) p.push("Uma das fotos ficou grande demais.");
  const textos = [titulo, e.procedimento, e.descricao, ...fotos.map((f) => f.legenda)].filter(Boolean).join(" ");
  const nome = e.paciente?.nome ? nomeNoTexto(textos, e.paciente.nome) : null;
  if (nome) p.push(`Tire "${nome}" do texto: é do nome do paciente.`);
  if (textoComercial(textos)) p.push("Tire preço, desconto, parcelas ou promoção do texto (regra do CFO).");
  if (e.autorizacao !== true) p.push("Confirme que o paciente assinou a autorização de uso de imagem.");
  if (e.aparece_rosto === true && e.autoriza_rosto !== true) {
    p.push("Confirme que a autorização permite mostrar o rosto, ou use fotos sem o rosto.");
  }
  return p;
}

/** Dados de "gravar" tipo "caso_site", com os ids e caminhos que a API deu no envio. */
export function montarCaso(estado, envio, publicar = true) {
  const fotos = estado.fotos.map((f, i) => {
    const destino = envio.fotos[i];
    return {
      foto_id: destino.foto_id,
      caminho: destino.caminho,
      tipo: f.tipo,
      legenda: String(f.legenda ?? "").trim() || null,
      largura: f.largura ?? null,
      altura: f.altura ?? null,
    };
  });
  return {
    caso_id: envio.caso_id,
    paciente_id: estado.paciente.id,
    titulo: String(estado.titulo ?? "").trim(),
    procedimento: String(estado.procedimento ?? "").trim() || null,
    descricao: String(estado.descricao ?? "").trim() || null,
    autorizacao: estado.autorizacao === true,
    aparece_rosto: estado.aparece_rosto === true,
    autoriza_rosto: estado.autoriza_rosto === true,
    publicar,
    fotos,
    texto_original: `Pelo site: ${publicar ? "publicou" : "guardou"} o caso "${
      String(estado.titulo ?? "").trim()
    }" na página de casos`,
  };
}

/** Ordem das fotos: todas as de antes, depois as de depois (como no site). */
export function ordenarFotos(fotos) {
  return [...fotos.filter((f) => f.tipo === "antes"), ...fotos.filter((f) => f.tipo === "depois")];
}

/** Situação para a lista: texto e cor da etiqueta. */
export function rotuloSituacao(caso, dataCurta = (d) => d) {
  if (caso?.autorizacao_revogada) return { texto: "Autorização retirada", cor: "etiqueta-alerta" };
  if (caso?.situacao === "publicado") {
    return { texto: `No site${caso.desde ? ` desde ${dataCurta(caso.desde)}` : ""}`, cor: "etiqueta-ok" };
  }
  if (caso?.situacao === "retirado") return { texto: "Fora do site", cor: "etiqueta-apagada" };
  return { texto: "Guardado, sem publicar", cor: "etiqueta-aviso" };
}
