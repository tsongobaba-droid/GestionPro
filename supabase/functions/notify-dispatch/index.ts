// =====================================================================
// CACAO PROFIT — Edge Function « notify-dispatch » (Prompt 12).
//
// Envoie les notifications en attente sur les téléphones (service Expo Push) et rapporte chaque
// résultat à la base. Les canaux SMS / e-mail / WhatsApp sont prêts côté base mais AUCUN prestataire
// n'est branché : sans prestataire, l'envoi est marqué « échec : aucun prestataire configuré ».
//
// Sécurité : appelée uniquement avec l'en-tête « x-dispatch-secret » égal au secret DISPATCH_SECRET
// (à définir dans les secrets du projet Supabase, jamais dans le code). La clé service_role est fournie
// automatiquement par Supabase à la fonction ; elle ne quitte jamais le serveur.
//
// Statuts honnêtes : « sent » = accepté par Expo (ticket reçu) ; « confirmed » n'est jamais écrit ici,
// faute d'avoir vérifié le reçu de livraison du prestataire.
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

interface Job {
  id: string; channel: 'push' | 'sms' | 'email' | 'whatsapp'; provider: string | null; title: string; body: string; priority: string;
  notification_id: string; ref_type: string | null; ref_id: string | null; tokens: string[] | null;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('DISPATCH_SECRET');
  if (!secret || req.headers.get('x-dispatch-secret') !== secret) return new Response('Non autorisé', { status: 401 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const report = (id: string, status: 'sent' | 'failed', ref: string | null, error: string | null) =>
    db.rpc('notification_dispatch_report', { p_id: id, p_status: status, p_provider_ref: ref, p_error: error });

  const claim = await db.rpc('notification_dispatch_claim', { p_limit: 100 });
  if (claim.error) return new Response(claim.error.message, { status: 500 });
  const jobs = (claim.data ?? []) as Job[];
  let sent = 0;
  let failed = 0;

  for (const job of jobs) {
    if (job.channel !== 'push') {
      await report(job.id, 'failed', null, `Prestataire « ${job.provider ?? '?'} » non branché sur le serveur.`);
      failed++;
      continue;
    }
    const tokens = job.tokens ?? [];
    if (!tokens.length) { await report(job.id, 'failed', null, 'Aucun téléphone enregistré.'); failed++; continue; }
    try {
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(tokens.map((to) => ({
          to, title: job.title, body: job.body, sound: 'default', priority: job.priority === 'critical' || job.priority === 'important' ? 'high' : 'default',
          data: { notification_id: job.notification_id, ref_type: job.ref_type, ref_id: job.ref_id },
        }))),
      });
      const out = await res.json() as { data?: { status: string; id?: string; message?: string }[] };
      const tickets = out.data ?? [];
      const ok = tickets.find((t) => t.status === 'ok');
      if (res.ok && ok) { await report(job.id, 'sent', ok.id ?? null, null); sent++; }
      else { await report(job.id, 'failed', null, tickets.map((t) => t.message).filter(Boolean).join(' ; ') || `HTTP ${res.status}`); failed++; }
    } catch (e) {
      await report(job.id, 'failed', null, e instanceof Error ? e.message : String(e));
      failed++;
    }
  }
  return Response.json({ claimed: jobs.length, sent, failed });
});
