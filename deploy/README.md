# Deploying to Google Cloud

Runs everything on one Compute Engine VM with Docker Compose: Caddy (automatic HTTPS), the app, and PostgreSQL with pgvector. Only ports 80 and 443 are open to the app; the database is not reachable from outside.

**Cost:** roughly US$20 a month for the VM, disk and IP address. Check the [pricing calculator](https://cloud.google.com/products/calculator) for your region. Gemini usage is billed separately.

You push code to GitHub, and the server pulls it. Run commands from the project root on your own computer, unless a step says **on the server**. The region here is Mumbai (`asia-south1`).

## 1. Install the CLI and log in

```bash
sudo snap install google-cloud-cli --classic
gcloud auth login
```

## 2. Choose a project

Create one in the [console](https://console.cloud.google.com/projectcreate) and [link billing](https://console.cloud.google.com/billing/projects) to it. Then:

```bash
gcloud projects list
gcloud config set project YOUR_PROJECT_ID
gcloud services enable compute.googleapis.com
```

## 3. Create the server

Billing starts here.

```bash
gcloud compute addresses create rag-ip --region=asia-south1

gcloud compute firewall-rules create rag-web --allow=tcp:80,tcp:443 --target-tags=rag-web

gcloud compute instances create rag-server \
  --zone=asia-south1-a --machine-type=e2-small \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --boot-disk-size=20GB --address=rag-ip --tags=rag-web \
  --no-service-account --no-scopes \
  --metadata-from-file=startup-script=deploy/server-setup.sh
```

## 4. Push the code

```bash
git add .
git status        # check that no .env file is listed
git commit -m "Add document Q&A app"
git push
```

## 5. Give the server read access to the repository

Open a shell **on the server**. If it asks for a passphrase for your SSH key, press Enter twice.

```bash
gcloud compute ssh rag-server --zone=asia-south1-a
```

**On the server**, create a key and print its public half:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N ""
cat ~/.ssh/id_ed25519.pub
```

Add the printed line on GitHub, in the repository's **Settings → Deploy keys → Add deploy key**. Leave "Allow write access" off. Then, still **on the server**:

```bash
git clone git@github.com:harsh1ghediya/rag_pipeline.git ~/rag
exit
```

## 6. Create the server's settings

Secrets never go through git. On **your computer**, with a complete local `.env`:

```bash
IP=$(gcloud compute addresses describe rag-ip --region=asia-south1 --format="value(address)")
node deploy/make-env.js "${IP//./-}.sslip.io"
gcloud compute scp deploy/.env rag-server:rag/deploy/.env --zone=asia-south1-a
```

This reuses your app password and Gemini settings, and generates new secrets for the rest. Use a strong password: the login page will be public. `sslip.io` provides a free name that points at the server's IP, because HTTPS certificates need a name. To use your own domain, point a DNS `A` record at the IP and pass the domain to `make-env.js` instead.

## 7. Start it

```bash
gcloud compute ssh rag-server --zone=asia-south1-a
```

**On the server**:

```bash
~/rag/deploy/update.sh
```

The first run takes several minutes and ends with the public address.

## Everyday tasks

| Task | How |
| --- | --- |
| Deploy an update | `git push`, then **on the server** `~/rag/deploy/update.sh` |
| Change the app password or domain | Edit `~/rag/deploy/.env` **on the server**, then run `update.sh`. `npm run hash-password` on your computer prints the password line |
| See logs | **On the server**: `cd ~/rag/deploy && sudo docker compose logs --tail=100 app` |
| Pause the server | `gcloud compute instances stop rag-server --zone=asia-south1-a` (disk and IP are still billed) |

Do not regenerate `deploy/.env` once the app has run: the database keeps its original `DB_PASSWORD`.

## Delete everything

This stops all charges and permanently deletes the uploaded document and chat.

```bash
gcloud compute instances delete rag-server --zone=asia-south1-a
gcloud compute addresses delete rag-ip --region=asia-south1
gcloud compute firewall-rules delete rag-web
```
