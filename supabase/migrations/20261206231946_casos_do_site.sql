-- =====================================================================
-- Casos do site: fotos de antes e depois que a Dra. publica sozinha na
-- página de casos do site público (andressafiorenzano.com.br/casos).
--
-- Ela monta o caso na tela "Casos do site" do site do consultório: escolhe o
-- paciente, escreve título e descrição e escolhe as fotos. O navegador
-- reduz cada foto, grava nela "Dra. ... · CRO-SP ..." e regrava em JPEG (sai
-- o GPS e os metadados); as fotos vão direto para o bucket privado
-- "documentos", em casos-site/<caso>/<foto>.jpg, por links de envio da API.
-- Depois mcp_salvar_caso_site grava o caso com as regras do CFO (Res. CFO
-- 196/2019): autorização do paciente por escrito, só foto do diagnóstico
-- (antes) e do resultado final (depois), nada que identifique o paciente,
-- sem preço nem promoção no texto.
--
-- O site público lê só os casos publicados pela Edge Function "casos" (sem
-- login), que devolve links temporários das fotos e nunca o paciente.
-- Nada se apaga: tirar do site é um registro novo em casos_site_situacoes.
-- Se o paciente retirar a autorização, o caso sai e não volta mais.
-- =====================================================================

create table public.casos_site (
  id uuid primary key,
  paciente_id uuid not null references public.pacientes (id),
  titulo text not null check (length(btrim(titulo)) between 3 and 80),
  procedimento text check (procedimento is null or length(btrim(procedimento)) between 2 and 40),
  descricao text check (descricao is null or length(descricao) <= 600),
  ordem int not null default 0 check (ordem between 0 and 999),
  aparece_rosto boolean not null default false,
  autorizacao_em timestamptz not null,
  autorizacao_por text not null,
  autorizacao_anexo_id uuid references public.anexos (id),
  enviado_por text not null default 'site',
  solicitacao_id uuid references public.solicitacoes (id),
  criado_em timestamptz not null default now()
);
comment on table public.casos_site is
  'Casos de antes e depois do site público. paciente_id e autorização são só internos. Só inclusão.';
comment on column public.casos_site.autorizacao_em is
  'Quando ela confirmou que o paciente assinou a autorização de uso de imagem (obrigatório).';
comment on column public.casos_site.ordem is 'Menor aparece primeiro no site; empate pelo mais recente.';
create index casos_site_paciente_idx on public.casos_site (paciente_id);
create index casos_site_solicitacao_idx on public.casos_site (solicitacao_id);

create table public.casos_site_fotos (
  id uuid primary key,
  caso_id uuid not null references public.casos_site (id),
  tipo text not null check (tipo in ('antes', 'depois')),
  posicao smallint not null check (posicao between 1 and 8),
  legenda text check (legenda is null or length(legenda) <= 120),
  caminho text not null unique check (caminho ~ '^casos-site/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),
  largura int check (largura is null or largura between 50 and 4000),
  altura int check (altura is null or altura between 50 and 4000),
  tamanho_bytes int not null check (tamanho_bytes > 0 and tamanho_bytes <= 5242880),
  criado_em timestamptz not null default now(),
  unique (caso_id, posicao),
  check (split_part(caminho, '/', 2) = caso_id::text and split_part(split_part(caminho, '/', 3), '.', 1) = id::text)
);
comment on table public.casos_site_fotos is
  'Fotos dos casos do site (bucket privado "documentos", pasta casos-site/). Só inclusão.';

create table public.casos_site_situacoes (
  id bigint generated always as identity primary key,
  caso_id uuid not null references public.casos_site (id),
  situacao text not null check (situacao in ('publicado', 'retirado')),
  motivo text check (motivo is null or length(btrim(motivo)) between 3 and 300),
  autorizacao_revogada boolean not null default false,
  quem text,
  solicitacao_id uuid references public.solicitacoes (id),
  em timestamptz not null default now(),
  check (situacao = 'retirado' or (motivo is null and not autorizacao_revogada))
);
comment on table public.casos_site_situacoes is
  'Histórico de publicar e tirar do site. O último registro manda. Só inclusão.';
create index casos_site_situacoes_caso_idx on public.casos_site_situacoes (caso_id, em desc, id desc);
create index casos_site_situacoes_solicitacao_idx on public.casos_site_situacoes (solicitacao_id);

create trigger casos_site_so_inclusao before update or delete on public.casos_site
  for each row execute function public.bloquear_alteracao();
create trigger casos_site_sem_truncate before truncate on public.casos_site
  for each statement execute function public.bloquear_alteracao();
create trigger casos_site_auditoria after insert on public.casos_site
  for each row execute function public.registrar_auditoria();
create trigger casos_site_fotos_so_inclusao before update or delete on public.casos_site_fotos
  for each row execute function public.bloquear_alteracao();
create trigger casos_site_fotos_sem_truncate before truncate on public.casos_site_fotos
  for each statement execute function public.bloquear_alteracao();
create trigger casos_site_fotos_auditoria after insert on public.casos_site_fotos
  for each row execute function public.registrar_auditoria();
create trigger casos_site_situacoes_so_inclusao before update or delete on public.casos_site_situacoes
  for each row execute function public.bloquear_alteracao();
create trigger casos_site_situacoes_sem_truncate before truncate on public.casos_site_situacoes
  for each statement execute function public.bloquear_alteracao();
create trigger casos_site_situacoes_auditoria after insert on public.casos_site_situacoes
  for each row execute function public.registrar_auditoria();

alter table public.casos_site enable row level security;
alter table public.casos_site_fotos enable row level security;
alter table public.casos_site_situacoes enable row level security;
revoke all on public.casos_site, public.casos_site_fotos, public.casos_site_situacoes from anon, authenticated;

-- Situação atual de cada caso: rascunho (nunca publicado), publicado ou retirado.
create or replace function public.casos_site_estado()
returns table (caso_id uuid, situacao text, desde timestamptz, publicado_em timestamptz, autorizacao_revogada boolean)
language sql
stable
set search_path = ''
as $$
  select c.id,
         coalesce(u.situacao, 'rascunho'),
         coalesce(u.em, c.criado_em),
         p.em,
         coalesce(r.revogada, false)
    from public.casos_site c
    left join lateral (select s.situacao, s.em from public.casos_site_situacoes s
                        where s.caso_id = c.id order by s.em desc, s.id desc limit 1) u on true
    left join lateral (select s.em from public.casos_site_situacoes s
                        where s.caso_id = c.id and s.situacao = 'publicado' order by s.em desc, s.id desc limit 1) p on true
    left join lateral (select bool_or(s.autorizacao_revogada) as revogada from public.casos_site_situacoes s
                        where s.caso_id = c.id) r on true
$$;

-- Parte do nome ou do apelido do paciente que aparece no texto (null se nenhuma).
-- Compara sem acento e por palavra inteira; ignora partículas (de, da, dos...).
create or replace function public.caso_site_nome_no_texto(p_texto text, p_paciente uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select t.parte
    from public.pacientes p,
         lateral regexp_split_to_table(public.normalizar(concat_ws(' ', p.nome, p.apelido)), '[^a-z0-9]+') as t(parte)
   where p.id = p_paciente
     and length(t.parte) >= 3
     and t.parte not in ('das', 'dos', 'del', 'der', 'den', 'van', 'von')
     and public.normalizar(p_texto) ~ ('(^|[^a-z0-9])' || t.parte || '([^a-z0-9]|$)')
   limit 1
$$;

-- Texto com preço, desconto ou promoção (proibido junto de antes e depois).
create or replace function public.caso_site_texto_comercial(p_texto text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_texto, '') ~ 'R\$'
      or public.normalizar(p_texto) ~ '(^|[^a-z])(reais|desconto|descontos|promocao|promocoes|promocional|gratis|gratuito|gratuita|parcela|parcelas|parcelado)([^a-z]|$)'
$$;

-- Criar (padrão), publicar ou tirar do site um caso.
-- criar: {caso_id, paciente_id, titulo, procedimento?, descricao?, ordem?, autorizacao: true,
--         aparece_rosto?, autoriza_rosto?, autorizacao_anexo_id?, publicar? (padrão true),
--         fotos: [{foto_id, caminho, tipo: antes|depois, legenda?, largura?, altura?, tamanho_bytes}]}
-- publicar: {caso_id}; retirar: {caso_id, motivo?, autorizacao_revogada?}
create or replace function public.mcp_salvar_caso_site(p_dados jsonb, p_texto_original text default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_acao text := coalesce(nullif(public.normalizar(p_dados ->> 'acao'), ''), 'criar');
  v_caso public.casos_site;
  v_est record;
  v_pac public.pacientes;
  v_id uuid;
  v_titulo text := btrim(coalesce(p_dados ->> 'titulo', ''));
  v_proc text := nullif(btrim(coalesce(p_dados ->> 'procedimento', '')), '');
  v_desc text := nullif(btrim(coalesce(p_dados ->> 'descricao', '')), '');
  v_ordem int;
  v_rosto boolean := coalesce((p_dados ->> 'aparece_rosto')::boolean, false);
  v_anexo uuid;
  v_fotos jsonb := coalesce(p_dados -> 'fotos', '[]'::jsonb);
  v_foto jsonb;
  v_pos int := 0;
  v_tipo text;
  v_legenda text;
  v_nome text;
  v_quem text;
  v_publicar boolean := coalesce((p_dados ->> 'publicar')::boolean, true);
  v_revogar boolean := coalesce((p_dados ->> 'autorizacao_revogada')::boolean, false);
  v_motivo text := nullif(btrim(coalesce(p_dados ->> 'motivo', '')), '');
  v_avisos text[] := '{}';
begin
  perform public.iniciar_solicitacao('salvar_caso_site', p_dados, p_texto_original);
  if v_acao not in ('criar', 'publicar', 'retirar') then
    raise exception 'Ação "%" desconhecida. Use criar, publicar ou retirar.', p_dados ->> 'acao';
  end if;
  begin
    v_id := (p_dados ->> 'caso_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'Caso inválido.';
  end;
  if v_id is null then raise exception 'Falta o caso.'; end if;

  -- Quem fez: a pessoa da conta do site (Guilherme etc.) ou a Dra.
  select coalesce(pc.pessoa, 'Dra.') into v_quem
    from public.painel_contas pc
   where pc.usuario_id = nullif(current_setting('app.usuario', true), '')::uuid;
  v_quem := coalesce(v_quem, case when current_setting('app.cliente', true) = 'site' then 'Dra.' else 'Claude' end);

  if v_acao in ('publicar', 'retirar') then
    select * into v_caso from public.casos_site where id = v_id;
    if not found then raise exception 'Caso não encontrado.'; end if;
    select * into v_est from public.casos_site_estado() e where e.caso_id = v_id;

    if v_acao = 'publicar' then
      if v_est.autorizacao_revogada then
        raise exception 'O paciente retirou a autorização de uso de imagem deste caso: ele não volta para o site.';
      end if;
      if v_est.situacao = 'publicado' then
        return jsonb_build_object('status', 'sem_mudanca', 'mensagem', 'Esse caso já está no site.');
      end if;
      insert into public.casos_site_situacoes (caso_id, situacao, quem, solicitacao_id)
      values (v_id, 'publicado', v_quem, public.fin_solicitacao());
      return jsonb_build_object('status', 'ok', 'caso_id', v_id, 'situacao', 'publicado',
        'mensagem', 'Publicado. Aparece na página de casos do site em até 5 minutos.');
    end if;

    -- retirar
    if v_motivo is not null and length(v_motivo) < 3 then
      raise exception 'Escreva o motivo com pelo menos 3 letras, ou deixe em branco.';
    end if;
    if v_est.situacao <> 'publicado' and not (v_revogar and not v_est.autorizacao_revogada) then
      return jsonb_build_object('status', 'sem_mudanca', 'mensagem', 'Esse caso já não está no site.');
    end if;
    insert into public.casos_site_situacoes (caso_id, situacao, motivo, autorizacao_revogada, quem, solicitacao_id)
    values (v_id, 'retirado', left(v_motivo, 300), v_revogar, v_quem, public.fin_solicitacao());
    return jsonb_build_object('status', 'ok', 'caso_id', v_id, 'situacao', 'retirado',
      'mensagem', case when v_revogar
        then 'Saiu do site e não volta mais (o paciente retirou a autorização). As fotos continuam guardadas, fora do site.'
        else 'Saiu do site em até 5 minutos. As fotos continuam guardadas; dá para publicar de novo.' end);
  end if;

  -- criar
  if exists (select 1 from public.casos_site where id = v_id) then
    raise exception 'Esse caso já foi gravado.';
  end if;
  begin
    select * into v_pac from public.pacientes where id = (p_dados ->> 'paciente_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'Paciente inválido.';
  end;
  if v_pac.id is null then raise exception 'Escolha o paciente do caso.'; end if;

  if coalesce((p_dados ->> 'autorizacao')::boolean, false) is not true then
    raise exception 'Só dá para gravar o caso com a autorização de uso de imagem assinada pelo paciente. Confirme na caixa.';
  end if;
  if v_rosto and coalesce((p_dados ->> 'autoriza_rosto')::boolean, false) is not true then
    raise exception 'A foto mostra o rosto: confirme que a autorização assinada permite mostrar o rosto.';
  end if;

  if length(v_titulo) < 3 or length(v_titulo) > 80 then
    raise exception 'O título precisa ter de 3 a 80 letras (ex.: "Implante unitário no dente da frente").';
  end if;
  if v_proc is not null and (length(v_proc) < 2 or length(v_proc) > 40) then
    raise exception 'O procedimento precisa ter de 2 a 40 letras (ex.: Implante, Clareamento).';
  end if;
  if v_desc is not null and length(v_desc) > 600 then
    raise exception 'A descrição pode ter no máximo 600 letras.';
  end if;
  begin
    v_ordem := coalesce(nullif(p_dados ->> 'ordem', '')::int, 0);
  exception when others then
    raise exception 'Ordem inválida.';
  end;
  if v_ordem < 0 or v_ordem > 999 then raise exception 'A ordem vai de 0 a 999.'; end if;

  v_nome := public.caso_site_nome_no_texto(concat_ws(' ', v_titulo, v_proc, v_desc), v_pac.id);
  if v_nome is not null then
    raise exception 'O texto tem "%", que é do nome do paciente. Tire para não identificar o paciente no site.', v_nome;
  end if;
  if public.caso_site_texto_comercial(concat_ws(' ', v_titulo, v_proc, v_desc)) then
    raise exception 'Tire preço, desconto, parcelas ou promoção do texto: o CFO não permite isso junto de antes e depois.';
  end if;

  if nullif(p_dados ->> 'autorizacao_anexo_id', '') is not null then
    begin
      v_anexo := (p_dados ->> 'autorizacao_anexo_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'Anexo da autorização inválido.';
    end;
    if not exists (select 1 from public.anexos a where a.id = v_anexo and a.paciente_id = v_pac.id
                     and not exists (select 1 from public.anexos_retirados r where r.anexo_id = a.id)) then
      raise exception 'O anexo da autorização não está na ficha desse paciente.';
    end if;
  end if;

  if jsonb_typeof(v_fotos) <> 'array' or jsonb_array_length(v_fotos) < 2 then
    raise exception 'Escolha pelo menos uma foto de antes e uma de depois.';
  end if;
  if jsonb_array_length(v_fotos) > 8 then
    raise exception 'No máximo 8 fotos por caso.';
  end if;
  if not exists (select 1 from jsonb_array_elements(v_fotos) f where f ->> 'tipo' = 'antes')
     or not exists (select 1 from jsonb_array_elements(v_fotos) f where f ->> 'tipo' = 'depois') then
    raise exception 'Escolha pelo menos uma foto de antes (diagnóstico) e uma de depois (resultado final).';
  end if;

  insert into public.casos_site (id, paciente_id, titulo, procedimento, descricao, ordem, aparece_rosto,
                                 autorizacao_em, autorizacao_por, autorizacao_anexo_id, enviado_por, solicitacao_id)
  values (v_id, v_pac.id, v_titulo, v_proc, v_desc, v_ordem, v_rosto, now(), v_quem, v_anexo,
          coalesce(nullif(current_setting('app.cliente', true), ''), 'mcp'), public.fin_solicitacao())
  returning * into v_caso;

  for v_foto in select value from jsonb_array_elements(v_fotos) loop
    v_pos := v_pos + 1;
    v_tipo := v_foto ->> 'tipo';
    if v_tipo is null or v_tipo not in ('antes', 'depois') then
      raise exception 'Cada foto é de antes (diagnóstico) ou de depois (resultado final). Fotos durante o tratamento não podem ir para o site.';
    end if;
    v_legenda := nullif(btrim(coalesce(v_foto ->> 'legenda', '')), '');
    if v_legenda is not null then
      if length(v_legenda) > 120 then raise exception 'A legenda da foto pode ter no máximo 120 letras.'; end if;
      v_nome := public.caso_site_nome_no_texto(v_legenda, v_pac.id);
      if v_nome is not null then
        raise exception 'A legenda tem "%", que é do nome do paciente. Tire para não identificar o paciente.', v_nome;
      end if;
      if public.caso_site_texto_comercial(v_legenda) then
        raise exception 'Tire preço, desconto ou promoção da legenda da foto.';
      end if;
    end if;
    begin
      insert into public.casos_site_fotos (id, caso_id, tipo, posicao, legenda, caminho, largura, altura, tamanho_bytes)
      values ((v_foto ->> 'foto_id')::uuid, v_id, v_tipo, v_pos, v_legenda, v_foto ->> 'caminho',
              nullif(v_foto ->> 'largura', '')::int, nullif(v_foto ->> 'altura', '')::int,
              (v_foto ->> 'tamanho_bytes')::int);
    exception
      when check_violation or not_null_violation or invalid_text_representation or unique_violation then
        raise exception 'A foto % não chegou certa. Tente enviar o caso de novo.', v_pos;
    end;
  end loop;

  if v_publicar then
    insert into public.casos_site_situacoes (caso_id, situacao, quem, solicitacao_id)
    values (v_id, 'publicado', v_quem, public.fin_solicitacao());
  end if;

  if v_pac.consentimento_imagem_em is null and v_anexo is null then
    v_avisos := array_append(v_avisos, 'Guarde o termo de uso de imagem assinado na ficha do paciente (aba Exames, tipo Documento).');
  end if;
  if v_pac.arquivado_em is not null then
    v_avisos := array_append(v_avisos, 'A ficha desse paciente está arquivada.');
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'status', 'ok',
    'caso', jsonb_build_object('id', v_caso.id, 'titulo', v_caso.titulo,
                               'situacao', case when v_publicar then 'publicado' else 'rascunho' end,
                               'fotos', v_pos),
    'mensagem', case when v_publicar
      then 'Caso publicado. Aparece na página de casos do site em até 5 minutos.'
      else 'Caso guardado sem publicar. Publique quando quiser.' end,
    'avisos', case when cardinality(v_avisos) > 0 then to_jsonb(v_avisos) end));
end
$$;

-- O que o site público mostra: só casos publicados, sem paciente nem autorização.
-- "arquivo" é o caminho no Storage; a Edge Function "casos" troca por um link
-- temporário e tira o caminho antes de responder.
create or replace function public.casos_site_publicos()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('casos', coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id,
           'titulo', c.titulo,
           'procedimento', c.procedimento,
           'descricao', c.descricao,
           'publicado_em', (e.publicado_em at time zone public.fuso())::date,
           'fotos', (select coalesce(jsonb_agg(jsonb_build_object(
                              'arquivo', f.caminho, 'tipo', f.tipo, 'legenda', f.legenda,
                              'largura', f.largura, 'altura', f.altura)
                            order by (f.tipo = 'depois'), f.posicao), '[]'::jsonb)
                       from public.casos_site_fotos f where f.caso_id = c.id))
         order by c.ordem, e.publicado_em desc, c.id), '[]'::jsonb))
    from public.casos_site c
    join public.casos_site_estado() e on e.caso_id = c.id
   where e.situacao = 'publicado'
$$;

create or replace function public.casos_site_total()
returns int
language sql
stable
set search_path = ''
as $$
  select count(*)::int from public.casos_site_estado() e where e.situacao = 'publicado'
$$;

-- Tela "Casos do site" (com login): todos os casos, com paciente e situação.
create or replace function public.painel_casos_site(p_params jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'assinatura', (select concat_ws(' · ', nullif(btrim(c.dentista_nome), ''), nullif(btrim(c.cro), ''))
                     from public.configuracao c limit 1),
    'pagina', (select rtrim(nullif(btrim(c.site), ''), '/') || '/casos' from public.configuracao c limit 1),
    'no_site', public.casos_site_total(),
    'casos', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'id', c.id,
                'titulo', c.titulo,
                'procedimento', c.procedimento,
                'descricao', c.descricao,
                'ordem', c.ordem,
                'paciente_id', c.paciente_id,
                'paciente', p.nome,
                'situacao', e.situacao,
                'desde', (e.desde at time zone public.fuso())::date,
                'publicado_em', (e.publicado_em at time zone public.fuso())::date,
                'autorizacao_revogada', case when e.autorizacao_revogada then true end,
                'aparece_rosto', case when c.aparece_rosto then true end,
                'autorizacao_em', (c.autorizacao_em at time zone public.fuso())::date,
                'autorizacao_por', c.autorizacao_por,
                'motivo', (select s.motivo from public.casos_site_situacoes s where s.caso_id = c.id
                            and e.situacao = 'retirado' order by s.em desc, s.id desc limit 1),
                'fotos', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                                   'id', f.id, 'tipo', f.tipo, 'legenda', f.legenda, 'arquivo', f.caminho,
                                   'largura', f.largura, 'altura', f.altura))
                                 order by (f.tipo = 'depois'), f.posicao), '[]'::jsonb)
                            from public.casos_site_fotos f where f.caso_id = c.id)))
              order by (e.situacao = 'publicado') desc, c.ordem, c.criado_em desc), '[]'::jsonb)
                from public.casos_site c
                join public.casos_site_estado() e on e.caso_id = c.id
                join public.pacientes p on p.id = c.paciente_id)))
$$;

-- O site grava casos pela mesma regra (painel_gravar, tipos "caso_site",
-- "publicar_caso" e "retirar_caso").
create or replace function public.painel_gravar(p_usuario uuid, p_sessao uuid, p_acao text, p_dados jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_texto text := left(coalesce(nullif(btrim(p_dados ->> 'texto_original'), ''), 'Lançado pelo site'), 500);
  v_mov jsonb;
  v_orc public.orcamentos;
  v_orc_id uuid;
begin
  if p_acao not in ('pagamento', 'estornar_pagamento', 'despesa', 'estornar_despesa', 'estoque', 'anexo',
                    'retirar_anexo', 'orcamento', 'orcamento_pdf', 'caso_site', 'publicar_caso',
                    'retirar_caso') then
    raise exception 'Lançamento "%" desconhecido.', p_acao;
  end if;
  if not public.painel_autorizar(p_usuario, p_sessao, 'gravar:' || p_acao, null) then
    return jsonb_build_object('status', 'sessao_expirada');
  end if;
  perform set_config('app.cliente', 'site', true);
  perform set_config('app.usuario', p_usuario::text, true);

  if p_acao = 'pagamento' then
    return public.mcp_registrar_pagamento(
      jsonb_build_object('acao', 'pagamento') || public.painel_campos(p_dados, array[
        'paciente_id', 'valor', 'forma', 'data', 'parcelas_cartao', 'descricao', 'orcamento_id',
        'confirmar_duplicado', 'quitar_parcela']),
      v_texto);
  elsif p_acao = 'estornar_pagamento' then
    return public.mcp_registrar_pagamento(
      jsonb_build_object('acao', 'estornar') || public.painel_campos(p_dados, array['recebimento_id', 'motivo']),
      v_texto);
  elsif p_acao = 'despesa' then
    return public.mcp_registrar_despesa(
      jsonb_build_object('acao', 'registrar') || public.painel_campos(p_dados, array[
        'valor', 'categoria', 'data', 'descricao', 'fornecedor', 'forma', 'competencia', 'paciente_id',
        'confirmar_duplicada']),
      v_texto);
  elsif p_acao = 'estornar_despesa' then
    return public.mcp_registrar_despesa(
      jsonb_build_object('acao', 'estornar') || public.painel_campos(p_dados, array['despesa_id', 'motivo']),
      v_texto);
  elsif p_acao = 'anexo' then
    return public.mcp_registrar_anexo(
      jsonb_build_object('acao', 'registrar') || public.painel_campos(p_dados, array[
        'anexo_id', 'paciente_id', 'tipo', 'titulo', 'data_documento', 'observacao', 'caminho', 'nome_arquivo',
        'tipo_arquivo', 'tamanho_bytes']),
      v_texto);
  elsif p_acao = 'retirar_anexo' then
    return public.mcp_registrar_anexo(
      jsonb_build_object('acao', 'retirar') || public.painel_campos(p_dados, array['anexo_id', 'motivo']),
      v_texto);
  elsif p_acao = 'caso_site' then
    -- fotos já conferidas no Storage pela API (tamanho real)
    return public.mcp_salvar_caso_site(
      jsonb_build_object('acao', 'criar') || public.painel_campos(p_dados, array[
        'caso_id', 'paciente_id', 'titulo', 'procedimento', 'descricao', 'ordem', 'autorizacao', 'aparece_rosto',
        'autoriza_rosto', 'autorizacao_anexo_id', 'publicar', 'fotos']),
      v_texto);
  elsif p_acao = 'publicar_caso' then
    return public.mcp_salvar_caso_site(
      jsonb_build_object('acao', 'publicar') || public.painel_campos(p_dados, array['caso_id']),
      v_texto);
  elsif p_acao = 'retirar_caso' then
    return public.mcp_salvar_caso_site(
      jsonb_build_object('acao', 'retirar') || public.painel_campos(p_dados, array[
        'caso_id', 'motivo', 'autorizacao_revogada']),
      v_texto);
  elsif p_acao = 'orcamento' then
    -- No site, o orçamento tem só o que ela pôs no formulário (o plano do
    -- odontograma entra só se o site pedir).
    return public.mcp_montar_orcamento(
      jsonb_build_object('incluir_odontograma', false) || public.painel_campos(p_dados, array[
        'paciente_id', 'itens', 'incluir_odontograma', 'valores', 'validade_dias', 'desconto_percentual',
        'desconto_valor', 'pagamento', 'titulo', 'observacoes', 'apresentar', 'separado', 'campanha']),
      v_texto);
  elsif p_acao = 'orcamento_pdf' then
    -- PDF que o navegador desenhou e a API já guardou no Storage.
    begin
      v_orc_id := (p_dados ->> 'orcamento_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'Orçamento inválido.';
    end;
    select * into v_orc from public.orcamentos where id = v_orc_id;
    if not found then
      raise exception 'Orçamento não encontrado.';
    end if;
    if coalesce(p_dados ->> 'caminho', '') !~ ('^' || v_orc.paciente_id::text || '/orcamento-' || v_orc.numero ||
         case when v_orc.versao > 1 then '-v' || v_orc.versao else '' end ||
         '-[0-9]{8}-[0-9]{6}-[0-9a-f]{4}[.]pdf$') then
      raise exception 'Arquivo do orçamento inválido.';
    end if;
    return public.mcp_registrar_documento(jsonb_build_object(
      'tipo', 'orcamento',
      'referencia_id', v_orc.id,
      'caminho', p_dados ->> 'caminho',
      'titulo', 'Orçamento nº ' || v_orc.numero || case when v_orc.versao > 1 then ' v' || v_orc.versao else '' end,
      'tamanho_bytes', p_dados -> 'tamanho_bytes',
      'sha256', p_dados ->> 'sha256',
      'solicitacao_id', v_orc.solicitacao_id));
  end if;

  -- estoque: um movimento por vez (uso, perda, vencido, contagem, entrada)
  v_mov := public.painel_campos(p_dados, array['tipo', 'material', 'quantidade', 'unidade', 'motivo', 'preco_unitario']);
  if coalesce(v_mov ->> 'tipo', '') not in ('uso', 'perda', 'vencido', 'contagem', 'entrada') then
    raise exception 'Escolha o tipo: uso, perda, vencido, contagem ou entrada.';
  end if;
  return public.mcp_movimentar_estoque(
    jsonb_strip_nulls(jsonb_build_object('data', p_dados ->> 'data', 'movimentos', jsonb_build_array(v_mov))),
    v_texto);
end
$$;

create or replace function public.painel(p_acao text, p_params jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  p_params := coalesce(p_params, '{}'::jsonb);
  return case p_acao
    when 'inicio' then public.painel_inicio() || public.painel_inicio_extra() || public.painel_inicio_afazer()
    when 'agenda' then public.painel_agenda(p_params)
    when 'pacientes' then public.painel_pacientes(p_params)
    when 'paciente' then public.painel_paciente(p_params) || public.painel_paciente_anexos(p_params)
    when 'financeiro' then public.painel_financeiro(p_params) || public.painel_financeiro_extra(p_params)
    when 'estoque' then public.painel_estoque(p_params) || public.painel_estoque_extra(p_params)
                        || public.painel_estoque_materiais()
    when 'orcamentos' then public.painel_orcamentos(p_params)
    when 'orcamento_novo' then public.painel_orcamento_novo(p_params)
    when 'documentos' then public.painel_documentos(p_params)
    when 'precos' then public.painel_precos(p_params)
    when 'atividade' then public.painel_atividade(p_params)
    when 'configuracoes' then public.painel_ajustes(p_params)
    when 'casos_site' then public.painel_casos_site(p_params)
    else null
  end;
end
$$;

revoke execute on function
  public.casos_site_estado(), public.caso_site_nome_no_texto(text, uuid), public.caso_site_texto_comercial(text),
  public.mcp_salvar_caso_site(jsonb, text), public.casos_site_publicos(), public.casos_site_total(),
  public.painel_casos_site(jsonb), public.painel_gravar(uuid, uuid, text, jsonb), public.painel(text, jsonb)
  from public, anon, authenticated;
grant execute on function
  public.casos_site_estado(), public.caso_site_nome_no_texto(text, uuid), public.caso_site_texto_comercial(text),
  public.mcp_salvar_caso_site(jsonb, text), public.casos_site_publicos(), public.casos_site_total(),
  public.painel_casos_site(jsonb), public.painel_gravar(uuid, uuid, text, jsonb), public.painel(text, jsonb)
  to service_role;
