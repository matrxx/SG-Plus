#!/usr/bin/env bash
# Installe nginx en reverse proxy HTTPS devant la prod SG+.
# Usage : sudo bash deploy/install-nginx.sh
#
# - installe nginx
# - génère un certificat AUTO-SIGNÉ pour sgplus.c2rmf.culture.gouv.fr s'il
#   n'existe pas déjà (les navigateurs afficheront une alerte tant qu'il n'est
#   pas remplacé par un certificat officiel ou importé sur les postes)
# - installe deploy/nginx-sgplus.conf, vérifie la config et recharge nginx
# Peut être relancé sans risque.

set -euo pipefail

DOMAIN="sgplus.c2rmf.culture.gouv.fr"
CERT="/etc/ssl/certs/sgplus.crt"
KEY="/etc/ssl/private/sgplus.key"
HERE="$(cd "$(dirname "$0")" && pwd)"

if [ "$(id -u)" -ne 0 ]; then
  echo "À lancer avec sudo : sudo bash $0" >&2
  exit 1
fi

if ! command -v nginx >/dev/null; then
  echo "== Installation de nginx"
  # (le proxy du ministère est déjà configuré pour apt : /etc/apt/apt.conf.d/95proxies)
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y nginx
fi

if [ ! -f "$CERT" ] || [ ! -f "$KEY" ]; then
  echo "== Génération du certificat auto-signé pour $DOMAIN (valable 2 ans)"
  openssl req -x509 -nodes -newkey rsa:2048 -days 825 \
    -keyout "$KEY" -out "$CERT" \
    -subj "/C=FR/O=C2RMF/CN=$DOMAIN" \
    -addext "subjectAltName=DNS:$DOMAIN"
  chmod 600 "$KEY"
else
  echo "== Certificat existant conservé : $CERT"
fi

echo "== Installation de la configuration nginx"
install -m 644 "$HERE/nginx-sgplus.conf" /etc/nginx/sites-available/sgplus
ln -sf /etc/nginx/sites-available/sgplus /etc/nginx/sites-enabled/sgplus
# La page d'accueil par défaut de nginx ne doit pas répondre à la place de SG+
rm -f /etc/nginx/sites-enabled/default

nginx -t
systemctl enable --now nginx
systemctl reload nginx

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  echo "== Pare-feu : ouverture des ports 80 et 443"
  ufw allow 80/tcp
  ufw allow 443/tcp
fi

echo
echo "OK : https://$DOMAIN -> 127.0.0.1:3000"
echo "Certificat à distribuer aux postes (pour supprimer l'alerte) : $CERT"
