// API pública dos casos do site (antes e depois), só leitura e sem login.
// Sem dependências do Deno nem do Supabase, para testar localmente
// (tests/casos_site_test.ts).
//
// GET /casos           → {"casos": [{id, titulo, procedimento, descricao, publicado_em,
//                          fotos: [{url, tipo, legenda, largura, altura}]}]}
// GET /casos?total=1   → {"total": n}   (barato: não assina links)
//
// Só casos publicados (public.casos_site_publicos). O caminho da foto no
// Storage vira um link temporário e sai da resposta; paciente e autorização
// nunca chegam aqui. A resposta fica 5 minutos em cache.

export interface DependenciasCasos {
  /** public.casos_site_publicos(): {"casos": [... "fotos": [{"arquivo": caminho, ...}]]} */
  publicos: () => Promise<{ casos?: unknown[] } | null>;
  /** public.casos_site_total() */
  total: () => Promise<number>;
  /** Links temporários do bucket privado: caminho -> link. */
  assinar: (caminhos: string[], segundos: number) => Promise<Record<string, string>>;
}

/** Os links valem 12 h; a resposta fica 5 min em cache, então nunca chega vencida. */
export const VALIDADE_LINK = 12 * 60 * 60;
export const CACHE_SEGUNDOS = 300;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
  "Access-Control-Max-Age": "86400",
};

function json(corpo: unknown, status = 200, cache = true): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cache ? `public, max-age=${CACHE_SEGUNDOS}` : "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

interface FotoBanco {
  arquivo?: unknown;
  tipo?: unknown;
  legenda?: unknown;
  largura?: unknown;
  altura?: unknown;
}

const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const inteiro = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);

/** Monta a resposta pública: só os campos combinados, foto sem link fica de fora. */
export function montarCasos(dados: { casos?: unknown[] } | null, links: Record<string, string>) {
  const casos = [];
  for (const bruto of Array.isArray(dados?.casos) ? dados.casos : []) {
    const c = (bruto ?? {}) as Record<string, unknown>;
    const fotos = [];
    for (const f of (Array.isArray(c.fotos) ? c.fotos : []) as FotoBanco[]) {
      const url = typeof f?.arquivo === "string" ? links[f.arquivo] : undefined;
      if (!url || (f.tipo !== "antes" && f.tipo !== "depois")) continue;
      fotos.push({
        url,
        tipo: f.tipo,
        legenda: texto(f.legenda),
        largura: inteiro(f.largura),
        altura: inteiro(f.altura),
      });
    }
    if (!fotos.some((f) => f.tipo === "antes") || !fotos.some((f) => f.tipo === "depois")) continue;
    casos.push({
      id: String(c.id ?? ""),
      titulo: String(c.titulo ?? ""),
      procedimento: texto(c.procedimento),
      descricao: texto(c.descricao),
      publicado_em: texto(c.publicado_em),
      fotos,
    });
  }
  return { casos };
}

function caminhos(dados: { casos?: unknown[] } | null): string[] {
  const lista: string[] = [];
  for (const c of Array.isArray(dados?.casos) ? dados.casos : []) {
    for (const f of ((c as Record<string, unknown>)?.fotos ?? []) as FotoBanco[]) {
      if (typeof f?.arquivo === "string") lista.push(f.arquivo);
    }
  }
  return lista;
}

export function criarHandlerCasos(deps: DependenciasCasos) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "GET" && req.method !== "HEAD") return json({ erro: "Use GET." }, 405, false);
    const url = new URL(req.url);
    try {
      if (url.searchParams.has("total")) return json({ total: await deps.total() });
      const dados = await deps.publicos();
      const lista = caminhos(dados);
      const links = lista.length ? await deps.assinar(lista, VALIDADE_LINK) : {};
      return json(montarCasos(dados, links));
    } catch (e) {
      console.error(`casos: ${e instanceof Error ? e.message : String(e)}`);
      return json({ erro: "Os casos estão indisponíveis agora." }, 503, false);
    }
  };
}
