// Mise en page commune des e-mails SG+ (couleurs du portail).
//
// HTML « e-mail » : tableaux et styles en ligne uniquement, pour un rendu
// correct dans Outlook (bureau et web), Thunderbird et sur téléphone. Aucune
// image : rien à bloquer ni à télécharger, l'en-tête reste lisible partout.

const C = {
  accent: '#AA202D',
  ink: '#1E1B1A',
  ink2: '#4F4944',
  ink3: '#6B655D',
  line: '#E2DED7',
  bg: '#F4F2EE',
  soft: '#FAF9F7',
  ok: '#256B3F',
  okBg: '#E6F1EA',
  info: '#1D5C94',
  infoBg: '#E7F0F8',
};
const FONT = "'Segoe UI', -apple-system, 'Helvetica Neue', Arial, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Bouton « blindé » : cellule colorée + lien, cliquable partout (Outlook compris).
function button(href, label, { color = C.accent, outline = false } = {}) {
  const bg = outline ? '#ffffff' : color;
  const fg = outline ? color : '#ffffff';
  return (
    `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="display:inline-table;margin:0 8px 8px 0;"><tr>` +
    `<td align="center" bgcolor="${bg}" style="border-radius:6px;border:2px solid ${color};">` +
    `<a href="${esc(href)}" target="_blank" style="display:inline-block;padding:11px 22px;font-family:${FONT};font-size:15px;` +
    `font-weight:600;line-height:20px;color:${fg};text-decoration:none;border-radius:6px;">${esc(label)}</a></td></tr></table>`
  );
}

// Pastille de statut / repère
function pill(label, { color = C.info, bg = C.infoBg } = {}) {
  return `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${bg};color:${color};` +
    `font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:.2px;">${esc(label)}</span>`;
}

// Tableau libellé / valeur. `rows` : [[libellé, valeur, { html }?]]
function keyValues(rows) {
  return (
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">` +
    rows
      .map(([k, v, opt = {}], i) => {
        const border = i === rows.length - 1 ? '' : `border-bottom:1px solid ${C.line};`;
        const value = opt.html ? v : esc(v).replace(/\n/g, '<br>');
        return (
          `<tr><td valign="top" style="${border}padding:9px 12px 9px 0;width:38%;font-family:${FONT};font-size:13px;color:${C.ink3};">${esc(k)}</td>` +
          `<td valign="top" style="${border}padding:9px 0;font-family:${FONT};font-size:14px;color:${C.ink};font-weight:600;">${value}</td></tr>`
        );
      })
      .join('') +
    `</table>`
  );
}

// Section titrée (filet rouge à gauche) contenant un tableau libellé / valeur
function section(title, rows) {
  return (
    `<tr><td style="padding:22px 32px 0;">` +
    `<div style="border-left:3px solid ${C.accent};padding-left:10px;font-family:${SERIF};font-size:17px;color:${C.ink};margin:0 0 6px;">${esc(title)}</div>` +
    keyValues(rows) +
    `</td></tr>`
  );
}

// Encart gris (actions, informations)
function panel(inner) {
  return (
    `<tr><td style="padding:22px 32px 0;">` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>` +
    `<td bgcolor="${C.bg}" style="background:${C.bg};border-radius:8px;padding:18px 20px 12px;font-family:${FONT};font-size:14px;color:${C.ink2};">` +
    inner +
    `</td></tr></table></td></tr>`
  );
}

// Page complète.
//  - preheader : texte d'aperçu affiché dans la liste des messages
//  - eyebrow   : petite ligne au-dessus du titre (ex. « Nouvelle demande »)
//  - title     : titre principal ; badges : HTML à droite du titre (pastilles)
//  - blocks    : lignes <tr> produites par section()/panel()/paragraph()
//  - footer    : texte du pied (HTML autorisé)
function layout({ preheader = '', eyebrow = '', title = '', badges = '', blocks = [], footer = '', envLabel = process.env.ENV_LABEL }) {
  const env = String(envLabel || '').trim();
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg};">${esc(preheader)}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${C.bg}" style="background:${C.bg};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="640" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:640px;background:#ffffff;border:1px solid ${C.line};border-top:4px solid ${C.accent};border-radius:8px;">
<tr><td style="padding:18px 32px;border-bottom:1px solid ${C.line};">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
    <td style="font-family:${SERIF};font-size:24px;color:${C.ink};">SG<span style="color:${C.accent};">+</span>${env ? ` <span style="font-family:${FONT};font-size:11px;font-weight:700;color:#ffffff;background:#D9480F;border-radius:4px;padding:2px 6px;vertical-align:middle;">${esc(env)}</span>` : ''}</td>
    <td align="right" style="font-family:${FONT};font-size:12px;color:${C.ink3};">C2RMF · Services généraux</td>
  </tr></table>
</td></tr>
<tr><td style="padding:26px 32px 0;">
  ${eyebrow ? `<div style="font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${C.accent};margin:0 0 8px;">${esc(eyebrow)}</div>` : ''}
  <div style="font-family:${SERIF};font-size:26px;line-height:32px;color:${C.ink};margin:0 0 10px;">${esc(title)}</div>
  ${badges ? `<div>${badges}</div>` : ''}
</td></tr>
${blocks.join('\n')}
<tr><td style="padding:28px 32px 26px;">
  <div style="border-top:1px solid ${C.line};padding-top:14px;font-family:${FONT};font-size:12px;line-height:18px;color:${C.ink3};">${footer}</div>
</td></tr>
</table>
<div style="font-family:${FONT};font-size:11px;color:${C.ink3};padding:12px;">E-mail envoyé automatiquement par SG+, le portail des services généraux du C2RMF.</div>
</td></tr></table>
</body></html>`;
}

function paragraph(html) {
  return `<tr><td style="padding:16px 32px 0;font-family:${FONT};font-size:15px;line-height:23px;color:${C.ink};">${html}</td></tr>`;
}

module.exports = { layout, section, panel, paragraph, keyValues, button, pill, esc, COLORS: C, FONT, SERIF };
