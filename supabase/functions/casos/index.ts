// Edge Function "casos": casos de antes e depois publicados no site, só
// leitura e sem login. Publicar com verify_jwt = false (é pública como a
// página do site). Ela usa a chave secreta só para chamar
// casos_site_publicos / casos_site_total e assinar os links das fotos.

import { criarHandlerCasos } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";

function cabecalhosDaChave(): Record<string, string> {
  const novas = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (novas) {
    try {
      const chave = JSON.parse(novas)?.default;
      if (chave) return { apikey: chave };
    } catch (_) {
      // cai para a chave antiga
    }
  }
  const antiga = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (antiga) return { apikey: antiga, Authorization: `Bearer ${antiga}` };
  throw new Error("Chave secreta do Supabase ausente no ambiente da função.");
}

async function rpc(funcao: string): Promise<unknown> {
  const resposta = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${funcao}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...cabecalhosDaChave() },
    body: "{}",
  });
  if (!resposta.ok) throw new Error(`rpc ${funcao} falhou: ${resposta.status}`);
  return await resposta.json();
}

async function assinar(caminhos: string[], segundos: number): Promise<Record<string, string>> {
  const resposta = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/documentos`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...cabecalhosDaChave() },
    body: JSON.stringify({ expiresIn: segundos, paths: caminhos }),
  });
  const corpo = await resposta.json().catch(() => null);
  if (!resposta.ok || !Array.isArray(corpo)) throw new Error(`Storage ${resposta.status}`);
  const links: Record<string, string> = {};
  for (const x of corpo as { path?: string; signedURL?: string; error?: string }[]) {
    if (x.path && x.signedURL && !x.error) links[x.path] = `${SUPABASE_URL}/storage/v1${x.signedURL}`;
  }
  return links;
}

Deno.serve(criarHandlerCasos({
  publicos: async () => (await rpc("casos_site_publicos")) as { casos?: unknown[] } | null,
  total: async () => Number(await rpc("casos_site_total")) || 0,
  assinar,
}));
