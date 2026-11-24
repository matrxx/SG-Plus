// Routage des e-mails : à qui est envoyée chaque demande.
//
// Les adresses se règlent dans .env (une ou plusieurs, séparées par des
// virgules ou points-virgules). Tant qu'une adresse n'est pas renseignée, les
// demandes concernées sont ENREGISTRÉES normalement mais marquées
// "not_configured" (aucun e-mail ne part) : rien n'est perdu, et on peut
// renvoyer la notification depuis l'administration une fois l'adresse connue.
//
//   MAIL_TECHNIQUE    maintenance, ménage, livraison, manutention, véhicule
//                     (défaut : c2rmf.technique@culture.gouv.fr)
//   MAIL_RH           Arrivée/Départ (formulaire complet), demandes de badge
//                     (défaut : c2rmf.rh@culture.gouv.fr)
//   MAIL_INFORMATIQUE Arrivée/Départ, partie informatique seulement ;
//                     prêt de PC portable pour salle de réunion
//                     (défaut : c2rmf.informatique@culture.gouv.fr)
//   MAIL_ACCUEIL      perte de badge (en plus de MAIL_RH)
//   MAIL_EQUIPEMENTS  équipements de bureau
//   MAIL_QUAI         livraison / enlèvement au quai
//   MAIL_ACCES        accès externes, clés
//   MAIL_DEFAUT       toute demande sans destinataire dédié
//   MAIL_TEST         formulaire « Test d'envoi de mail » (défaut : kilyan.benhamma@culture.gouv.fr)
//
// Objet de chaque e-mail : "<Catégorie> - <Formulaire>"
//   ex. "Intervention technique - Ascenseur / Monte charges"
// (pour permettre à la réception de créer des règles de tri).

function list(value) {
  return String(value || '')
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function addresses() {
  return {
    technique: list(process.env.MAIL_TECHNIQUE || 'c2rmf.technique@culture.gouv.fr'),
    rh: list(process.env.MAIL_RH || 'c2rmf.rh@culture.gouv.fr'),
    informatique: list(process.env.MAIL_INFORMATIQUE || 'c2rmf.informatique@culture.gouv.fr'),
    accueil: list(process.env.MAIL_ACCUEIL),
    equipements: list(process.env.MAIL_EQUIPEMENTS),
    quai: list(process.env.MAIL_QUAI),
    acces: list(process.env.MAIL_ACCES),
    defaut: list(process.env.MAIL_DEFAUT),
    test: list(process.env.MAIL_TEST || 'kilyan.benhamma@culture.gouv.fr'),
  };
}

// Destinataires par formulaire ("catégorie/formulaire"). Une fonction reçoit
// les adresses et les données validées (pour router selon un choix).
const ROUTES = {
  'test/test_mail': (a) => a.test,
  'arrivee-depart/arrivee': (a) => a.rh,
  'arrivee-depart/depart': (a) => a.rh,
  'intervention-technique/ascenseur': (a) => a.technique,
  'intervention-technique/intervention': (a) => a.technique,
  'livraison-envoi/livraison': (a) => a.technique,
  'livraison-envoi/manutention': (a) => a.technique,
  'livraison-envoi/livraison_quai': (a) => (a.quai.length ? a.quai : a.defaut),
  'menage/menage_general': (a) => a.technique,
  'menage/menage_non_fait': (a) => a.technique,
  'vehicule/reservation': (a) => a.technique,
  'materiel-pret/pc_portable_reunion': (a) => a.informatique,
  'vehicule/acces_vehicule': (a) => (a.acces.length ? a.acces : a.technique),
  'equipements-bureau/mobilier_standard': (a) => (a.equipements.length ? a.equipements : a.defaut),
  'equipements-bureau/equip_specifiques': (a) => (a.equipements.length ? a.equipements : a.defaut),
  'acces-sites/acces_valise': (a) => (a.acces.length ? a.acces : a.defaut),
  'acces-sites/acces_prestataire': (a) => (a.acces.length ? a.acces : a.defaut),
  'acces-sites/cle_bureau': (a) => (a.acces.length ? a.acces : a.defaut),
  // Formulaire "Badge" : le destinataire dépend du type de demande (étape 1)
  'acces-sites/badge': (a, data) => {
    const type = data['1-radio'];
    if (type === 'Perte de badge') return [...new Set([...a.rh, ...a.accueil])];
    return a.rh; // demande de badge, modification de badge
  },
};

function recipientsFor(categoryKey, formKey, data) {
  const a = addresses();
  const route = ROUTES[`${categoryKey}/${formKey}`];
  const to = route ? route(a, data || {}) : a.defaut;
  return [...new Set(to)];
}

// E-mails découpés : un formulaire listé ici part en plusieurs e-mails.
// - sans `part` : le formulaire complet (pièces jointes et documents compris) ;
// - avec `part` : seulement les étapes marquées `mailParts: ['<part>']` dans
//   forms-data.js, sans document généré ; `label` est ajouté à l'objet.
const SPLITS = {
  'arrivee-depart/arrivee': (a) => [
    { to: a.rh },
    { to: a.informatique, part: 'informatique', label: 'Partie informatique' },
  ],
  'arrivee-depart/depart': (a) => [
    { to: a.rh },
    { to: a.informatique, part: 'informatique', label: 'Partie informatique' },
  ],
};

// Liste des e-mails à envoyer pour une demande : [{ to, part?, label? }].
function deliveriesFor(categoryKey, formKey, data) {
  const split = SPLITS[`${categoryKey}/${formKey}`];
  if (!split) return [{ to: recipientsFor(categoryKey, formKey, data) }];
  return split(addresses(), data || {}).map((d) => ({ ...d, to: [...new Set(d.to)] }));
}

module.exports = { addresses, recipientsFor, deliveriesFor, ROUTES, SPLITS };
