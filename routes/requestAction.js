// Page ouverte par les boutons de l'e-mail envoyé au service destinataire
// (voir lib/requestActions.js). Accessible sans compte : le jeton du lien
// fait office d'autorisation.
//
//   GET  /demande/action?t=<jeton>&a=take|done|part  → page de confirmation
//   POST /demande/action                              → exécute l'action

const express = require('express');
const rateLimit = require('express-rate-limit');
const { escapeHtml } = require('../utils/mailer');
const { findByToken, performAction } = require('../lib/requestActions');

const router = express.Router();

// Jetons de 256 bits : impossibles à deviner, la limite ne sert qu'à éviter
// qu'un script ne martèle la base.
router.use(
  rateLimit({ windowMs: 15 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false })
);

const ACTIONS = {
  take: { verb: 'Je prends en charge', title: 'Prendre en charge la demande' },
  done: { verb: 'Marquer comme traitée', title: 'Marquer la demande comme traitée' },
  part: { verb: 'Marquer comme faite', title: 'Signaler votre partie comme faite' },
};

const PART_LABELS = { informatique: 'Partie informatique' };

function fmt(date) {
  return date
    ? new Date(date).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })
    : '';
}

function page(title, inner, tone = 'neutral') {
  const colors = { ok: '#256B3F', warn: '#8A5700', danger: '#B3261E', neutral: '#AA202D' };
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(title)} · SG+</title>
<link rel="icon" href="/favicon.png">
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#F4F2EE;color:#1E1B1A;font:15px/1.55 "Segoe UI",system-ui,-apple-system,Arial,sans-serif}
  header{background:#fff;border-top:4px solid #AA202D;border-bottom:1px solid #E2DED7;padding:14px 20px;display:flex;align-items:center;gap:10px}
  header img{width:32px;height:32px}
  header span{font:22px Georgia,"Times New Roman",serif}
  main{max-width:560px;margin:32px auto;padding:0 16px}
  .card{background:#fff;border:1px solid #E2DED7;border-radius:8px;padding:24px;border-top:4px solid ${colors[tone]}}
  h1{font:400 24px Georgia,"Times New Roman",serif;margin:0 0 14px}
  dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0 0 18px;font-size:14px}
  dt{color:#6B655D} dd{margin:0}
  label{display:block;font-size:14px;margin:0 0 6px;color:#4F4944}
  input[type=text]{width:100%;padding:10px 12px;border:1px solid #8F887E;border-radius:6px;font:inherit;margin-bottom:18px}
  input[type=text]:focus{outline:none;box-shadow:0 0 0 3px rgba(170,32,45,.18);border-color:#AA202D}
  .btns{display:flex;flex-wrap:wrap;gap:10px}
  button{font-family:inherit;font-weight:600;font-size:15px;padding:11px 20px;border-radius:6px;border:1px solid #AA202D;background:#AA202D;color:#fff;cursor:pointer}
  button.secondary{background:#fff;color:#1E1B1A;border-color:#C9C3B9}
  button:hover{filter:brightness(.93)}
  .msg{font-size:15px;margin:0 0 10px}
  .hint{font-size:13px;color:#6B655D;margin:16px 0 0}
</style></head>
<body><header><img src="/logo-96.png" alt=""><span>SG+</span></header>
<main><div class="card">${inner}</div></main></body></html>`;
}

function details(f) {
  const rows = [
    ['Demande', f.title],
    ['Référence', f.reference],
    ['Demandeur', `${f.first_name} ${f.last_name}`],
    ['Envoyée le', fmt(f.created_at)],
  ];
  if (f.part) rows.push(['Votre partie', PART_LABELS[f.part] || f.part]);
  if (f.taken_at) rows.push(['Prise en charge', `${fmt(f.taken_at)} — ${f.taken_by || ''}`]);
  if (f.treated_at) rows.push(['Traitée', `${fmt(f.treated_at)} — ${f.treated_by || ''}`]);
  return `<dl>${rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>`;
}

const INVALID = page(
  'Lien non valable',
  `<h1>Lien non valable</h1><p class="msg">Ce lien a expiré ou n'est pas complet. Si la demande doit encore être suivie, ` +
    `demandez à l'administrateur de SG+ de renvoyer l'e-mail.</p>`,
  'danger'
);

router.get('/action', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const f = await findByToken(req.query.t);
    if (!f) return res.status(404).send(INVALID);

    // Ce qui reste possible avec ce lien
    let possible;
    if (f.part) possible = f.partDone ? [] : ['part'];
    else if (f.status !== 'en_cours') possible = [];
    else possible = f.taken_at ? ['done'] : ['take', 'done'];

    if (possible.length === 0) {
      const why = f.part && f.partDone
        ? `Cette partie a déjà été signalée comme faite le ${fmt(f.partDone.created_at)} (${f.partDone.actor}).`
        : f.status === 'traitee'
          ? 'Cette demande est déjà traitée.'
          : 'Cette demande est close (annulée ou rejetée).';
      return res.send(page('Rien à faire', `<h1>Rien à faire</h1><p class="msg">${escapeHtml(why)}</p>${details(f)}`, 'ok'));
    }

    // L'action du bouton cliqué passe en premier ; l'autre reste proposée.
    const wanted = possible.includes(req.query.a) ? req.query.a : possible[0];
    const ordered = [wanted, ...possible.filter((a) => a !== wanted)];
    const buttons = ordered
      .map((a, i) => `<button type="submit" name="a" value="${a}"${i ? ' class="secondary"' : ''}>${escapeHtml(ACTIONS[a].verb)}</button>`)
      .join('');

    return res.send(
      page(
        ACTIONS[wanted].title,
        `<h1>${escapeHtml(ACTIONS[wanted].title)}</h1>${details(f)}
        <form method="post" action="/demande/action">
          <input type="hidden" name="t" value="${escapeHtml(req.query.t)}">
          <label for="name">Votre nom (facultatif, visible dans le suivi)</label>
          <input type="text" id="name" name="name" maxlength="80" autocomplete="name">
          <div class="btns">${buttons}</div>
        </form>
        <p class="hint">${f.part ? 'Le demandeur voit ce suivi dans « Mes demandes » sur SG+.' : 'Quand la demande est marquée comme traitée, le demandeur est prévenu par e-mail.'}</p>`
      )
    );
  } catch (err) {
    console.error('[demande/action] Erreur :', err);
    return res.status(500).send(page('Erreur', '<h1>Erreur</h1><p class="msg">Une erreur est survenue, veuillez réessayer.</p>', 'danger'));
  }
});

router.post('/action', express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const result = await performAction(req.body.t, req.body.a, req.body.name);
    if (result.code === 'invalid' && !result.found) return res.status(404).send(INVALID);

    const f = (await findByToken(req.body.t)) || result.found;
    const messages = {
      taken: ['Demande prise en charge', 'Merci ! Le demandeur voit maintenant que sa demande est prise en charge. Revenez sur ce même lien (bouton de l\'e-mail) pour la marquer comme traitée.', 'ok'],
      treated: ['Demande traitée', 'Merci ! La demande est marquée comme traitée et le demandeur en est prévenu par e-mail.', 'ok'],
      part_done: ['Partie signalée comme faite', 'Merci ! C\'est noté dans le suivi de la demande.', 'ok'],
      take_already: ['Déjà prise en charge', 'Quelqu\'un a déjà pris cette demande en charge. Vous pouvez la marquer comme traitée depuis l\'e-mail.', 'warn'],
      part_already: ['Déjà signalée', 'Cette partie a déjà été signalée comme faite.', 'warn'],
      closed: ['Rien à faire', f && f.status === 'traitee' ? 'Cette demande est déjà traitée.' : 'Cette demande est close (annulée ou rejetée).', 'warn'],
      invalid: ['Action impossible', 'Cette action n\'est pas disponible avec ce lien.', 'danger'],
    };
    const [title, text, tone] = messages[result.code] || messages.invalid;
    return res.send(page(title, `<h1>${escapeHtml(title)}</h1><p class="msg">${escapeHtml(text)}</p>${f ? details(f) : ''}`, tone));
  } catch (err) {
    console.error('[demande/action] Erreur :', err);
    return res.status(500).send(page('Erreur', '<h1>Erreur</h1><p class="msg">Une erreur est survenue, veuillez réessayer.</p>', 'danger'));
  }
});

module.exports = router;
