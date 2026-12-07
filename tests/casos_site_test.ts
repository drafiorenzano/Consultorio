// deno-lint-ignore-file no-explicit-any
// Casos do site: API pública (supabase/functions/casos/handler.ts) e regras
// do formulário (app/casos/regras.js), sem banco nem navegador.

import { CACHE_SEGUNDOS, criarHandlerCasos, montarCasos, VALIDADE_LINK } from "../supabase/functions/casos/handler.ts";
import {
  LADO_MAXIMO,
  marcaDagua,
  medidas,
  montarCaso,
  nomeNoTexto,
  ordenarFotos,
  problemasDoCaso,
  rotuloSituacao,
  textoComercial,
} from "../app/casos/regras.js";
import { igual, verdade } from "./util.ts";

const CASO = "55555555-5555-4555-8555-555555555555";
const A = `casos-site/${CASO}/66666666-6666-4666-8666-666666666666.jpg`;
const B = `casos-site/${CASO}/77777777-7777-4777-8777-777777777777.jpg`;

const DO_BANCO = {
  casos: [{
    id: CASO,
    titulo: "Implante unitário",
    procedimento: "Implante",
    descricao: null,
    publicado_em: "2026-12-06",
    fotos: [
      { arquivo: A, tipo: "antes", legenda: null, largura: 1600, altura: 1200 },
      { arquivo: B, tipo: "depois", legenda: "Resultado final", largura: 1600, altura: 1200 },
    ],
  }],
};

function montar(op: { publicos?: unknown; total?: number; falha?: boolean } = {}) {
  const chamadas: any[] = [];
  const handler = criarHandlerCasos({
    publicos: () => {
      chamadas.push("publicos");
      if (op.falha) return Promise.reject(new Error("banco fora"));
      return Promise.resolve((op.publicos ?? DO_BANCO) as any);
    },
    total: () => {
      chamadas.push("total");
      return Promise.resolve(op.total ?? 1);
    },
    assinar: (caminhos, segundos) => {
      chamadas.push({ assinar: caminhos, segundos });
      return Promise.resolve(Object.fromEntries(caminhos.map((c) => [c, `https://assinado/${c}?token=t`])));
    },
  });
  const pedir = async (caminho = "", method = "GET") => {
    const res = await handler(new Request(`https://x/functions/v1/casos${caminho}`, { method }));
    return { res, corpo: await res.json().catch(() => null) };
  };
  return { chamadas, pedir };
}

Deno.test("casos públicos: só os campos combinados, com link e sem o caminho interno", async () => {
  const { pedir, chamadas } = montar();
  const { res, corpo } = await pedir();
  igual(res.status, 200);
  igual(res.headers.get("access-control-allow-origin"), "*");
  igual(res.headers.get("cache-control"), `public, max-age=${CACHE_SEGUNDOS}`);
  igual(corpo, {
    casos: [{
      id: CASO,
      titulo: "Implante unitário",
      procedimento: "Implante",
      descricao: null,
      publicado_em: "2026-12-06",
      fotos: [
        { url: `https://assinado/${A}?token=t`, tipo: "antes", legenda: null, largura: 1600, altura: 1200 },
        {
          url: `https://assinado/${B}?token=t`,
          tipo: "depois",
          legenda: "Resultado final",
          largura: 1600,
          altura: 1200,
        },
      ],
    }],
  });
  verdade(!JSON.stringify(corpo).includes('"arquivo"'), "sem o caminho interno do Storage");
  igual(chamadas[1], { assinar: [A, B], segundos: VALIDADE_LINK });
  verdade(VALIDADE_LINK >= 6 * 3600, "link vale pelo menos 6 h");
});

Deno.test("casos públicos: nada além do combinado passa, mesmo se o banco mandar", () => {
  const r = montarCasos(
    { casos: [{ ...DO_BANCO.casos[0], paciente_id: "x", paciente: "Fulana", autorizacao_por: "Dra." }] },
    { [A]: "https://l/a", [B]: "https://l/b" },
  );
  igual(Object.keys(r.casos[0]).sort(), ["descricao", "fotos", "id", "procedimento", "publicado_em", "titulo"]);
  igual(Object.keys(r.casos[0].fotos[0]).sort(), ["altura", "largura", "legenda", "tipo", "url"]);
});

Deno.test("casos públicos: caso sem link de antes ou de depois fica de fora", () => {
  igual(montarCasos(DO_BANCO, { [A]: "https://l/a" }).casos.length, 0);
  igual(montarCasos({ casos: [] }, {}).casos, []);
  igual(montarCasos(null, {}).casos, []);
});

Deno.test("casos públicos: ?total=1 só conta, sem assinar links", async () => {
  const { pedir, chamadas } = montar({ total: 0 });
  const { res, corpo } = await pedir("?total=1");
  igual(res.status, 200);
  igual(corpo, { total: 0 });
  igual(chamadas, ["total"]);
});

Deno.test("casos públicos: sem casos não chama o Storage", async () => {
  const { pedir, chamadas } = montar({ publicos: { casos: [] } });
  igual((await pedir()).corpo, { casos: [] });
  igual(chamadas, ["publicos"]);
});

Deno.test("casos públicos: só leitura e erro não fica em cache", async () => {
  const { pedir } = montar();
  igual((await pedir("", "POST")).res.status, 405);
  igual((await pedir("", "OPTIONS")).res.status, 204);
  const falha = await montar({ falha: true }).pedir();
  igual(falha.res.status, 503);
  igual(falha.res.headers.get("cache-control"), "no-store");
});

// ------------------------------------------------------------------
// Formulário (app/casos/regras.js)
// ------------------------------------------------------------------
Deno.test("casos: foto reduz para 1600 px no lado maior e nunca aumenta", () => {
  igual(medidas(4032, 3024), { largura: LADO_MAXIMO, altura: 1200 });
  igual(medidas(3024, 4032), { largura: 1200, altura: LADO_MAXIMO });
  igual(medidas(800, 600), { largura: 800, altura: 600 });
});

Deno.test("casos: nome e CRO no canto, discreto e proporcional", () => {
  const m = marcaDagua("Dra. Andressa Fiorenzano · CRO-SP 175419", 1600, 1200)!;
  igual(m.texto, "Dra. Andressa Fiorenzano · CRO-SP 175419");
  verdade(m.fonte >= 12 && m.fonte <= 40, `fonte ${m.fonte}`);
  igual(marcaDagua("Dra. X", 300, 200)!.fonte, 12);
  igual(marcaDagua("", 1600, 1200), null);
});

Deno.test("casos: texto com preço ou promoção e nome do paciente são pegos", () => {
  verdade(textoComercial("Implante por R$ 1.800"), "R$");
  verdade(textoComercial("Clareamento com desconto"), "desconto");
  verdade(textoComercial("Promoção de dezembro"), "promoção");
  verdade(textoComercial("em 10 parcelas"), "parcelas");
  verdade(!textoComercial("Implante com coroa de cerâmica"), "texto normal");
  igual(nomeNoTexto("Sorriso da Mariana depois do clareamento", "Mariana dos Santos Lima"), "mariana");
  igual(nomeNoTexto("Implante na região dos molares", "Mariana dos Santos Lima"), null);
  igual(nomeNoTexto("Implante em José", "JOSÉ da Silva"), "jose");
  igual(nomeNoTexto("Limpeza completa", "Ana Lima"), null);
});

const FOTOS = [
  { tipo: "depois", legenda: "", tamanho: 300_000, largura: 1600, altura: 1200 },
  { tipo: "antes", legenda: " Diagnóstico ", tamanho: 280_000, largura: 1600, altura: 1200 },
];
const ESTADO = {
  paciente: { id: "p1", nome: "Mariana Lima" },
  titulo: " Implante unitário ",
  procedimento: "Implante",
  descricao: "",
  fotos: FOTOS,
  autorizacao: true,
  aparece_rosto: false,
  autoriza_rosto: false,
};

Deno.test("casos: formulário completo não tem problema", () => {
  igual(problemasDoCaso(ESTADO), []);
});

Deno.test("casos: o que falta aparece em português, um por linha", () => {
  const p = problemasDoCaso({
    ...ESTADO,
    paciente: null,
    titulo: "x",
    fotos: [FOTOS[1]],
    autorizacao: false,
    aparece_rosto: true,
  });
  igual(p, [
    "Escolha o paciente do caso (ele não aparece no site).",
    "Escreva um título de 3 a 80 letras.",
    "Escolha a foto de depois (resultado final).",
    "Confirme que o paciente assinou a autorização de uso de imagem.",
    "Confirme que a autorização permite mostrar o rosto, ou use fotos sem o rosto.",
  ]);
  igual(problemasDoCaso({ ...ESTADO, titulo: "Caso da Mariana" }), [
    'Tire "mariana" do texto: é do nome do paciente.',
  ]);
  igual(problemasDoCaso({ ...ESTADO, descricao: "Saiu por R$ 900" }), [
    "Tire preço, desconto, parcelas ou promoção do texto (regra do CFO).",
  ]);
  igual(problemasDoCaso({ ...ESTADO, fotos: Array(9).fill(FOTOS[0]).concat(FOTOS[1]) }), [
    "No máximo 8 fotos por caso.",
  ]);
});

Deno.test("casos: montarCaso usa os ids da API, antes primeiro e sem espaços sobrando", () => {
  const estado = { ...ESTADO, fotos: ordenarFotos(FOTOS) };
  const envio = {
    caso_id: CASO,
    fotos: [{ foto_id: "f1", caminho: "casos-site/c/f1.jpg" }, { foto_id: "f2", caminho: "casos-site/c/f2.jpg" }],
  };
  const d = montarCaso(estado, envio, true);
  igual(d.caso_id, CASO);
  igual(d.paciente_id, "p1");
  igual(d.titulo, "Implante unitário");
  igual(d.descricao, null);
  igual(d.publicar, true);
  igual(d.autorizacao, true);
  igual(d.fotos.map((f: any) => [f.foto_id, f.tipo, f.legenda]), [["f1", "antes", "Diagnóstico"], [
    "f2",
    "depois",
    null,
  ]]);
  verdade(!d.texto_original.includes("Mariana"), "texto da atividade sem o paciente");
  igual(montarCaso(estado, envio, false).publicar, false);
});

Deno.test("casos: etiqueta da situação", () => {
  igual(rotuloSituacao({ situacao: "publicado", desde: "2026-12-06" }, () => "06/12").texto, "No site desde 06/12");
  igual(rotuloSituacao({ situacao: "retirado" }).texto, "Fora do site");
  igual(rotuloSituacao({ situacao: "rascunho" }).texto, "Guardado, sem publicar");
  igual(rotuloSituacao({ situacao: "retirado", autorizacao_revogada: true }).cor, "etiqueta-alerta");
});
