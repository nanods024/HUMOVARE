# HUMOVARE

Menswear online store: a customer storefront, an admin portal and an API.

Live at [humovare.in](https://humovare.in) · admin at [humovare.in/admin](https://humovare.in/admin)

## Structure

```
shop/     Storefront    React · TypeScript · Vite · Tailwind
admin/    Admin portal  React · TypeScript · Vite (served at /admin)
server/   API           Node · Express · MongoDB · Cloudinary
docs/     API, deployment, email and payment notes
```

## Features

- Product catalogue, cart, wishlist and checkout (Cash on delivery or PhonePe)
- Customers sign in with Google
- Order tracking, cancellation and returns (7 days after delivery)
- Admin portal: products, stock, orders, returns and refunds, customers, dashboard
- Order emails to customers; new order, cancel and return alerts to the store inbox

## Run locally

```bash
npm install
cp server/.env.example server/.env   # fill in the values
cp shop/.env.example shop/.env
npm run dev
```

- Storefront: http://localhost:5173
- Admin: http://localhost:5174/admin
- API: http://localhost:5000

## Useful commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Run storefront, admin and API together |
| `npm run build` | Build storefront and admin |
| `npm start` | Start the API in production |
| `npm test --workspace server` | Run the server tests (in-memory database) |

More detail is in [docs/](docs/).
