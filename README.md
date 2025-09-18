# App Suite (Express + PostgreSQL)

API për regjistrim përdoruesish, destinacione dhe fatura me llogaritje automatike `peshë × 2.5 Lek`.

## Si të niset lokalisht
```bash
createdb appdb
psql appdb < schema.sql
cp .env.example .env
npm install
npm run dev
```

## Rrugët kryesore
- POST `/auth/register`
- POST `/auth/login`
- GET  `/destinations`
- POST `/destinations` (admin)
- POST `/invoices`
- GET  `/invoices`
- GET  `/invoices/:id`
- PATCH `/invoices/:id`

## Deploy në Railway (shpejt)
1. Krijo PostgreSQL në Railway dhe kopjo `DATABASE_URL`.
2. Lidhe repo-n e GitHub me Railway si “Web Service”.
3. Vendos **Environment Variables**: `DATABASE_URL`, `JWT_SECRET`, `PORT=8080`.
4. Nëse duhet, ekzekuto `psql < schema.sql` për të krijuar tabelat.
