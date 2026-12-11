// Servidor ligero en Node.js + Express para servir El Pollo Dorado y crear sesiones reales de Stripe Checkout
const express = require('express');
const path = require('path');
const Stripe = require('stripe');

const app = express();
const PORT = process.env.PORT || 3000;

// Inicializa Stripe usando la clave secreta configurada en Railway (STRIPE_SECRET_KEY)
const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
const stripe = stripeSecretKey ? new Stripe(stripeSecretKey) : null;

app.use(express.json());

// Sirve los archivos estáticos de la carpeta actual (index.html, logopollodorado.jpeg, etc.)
app.use(express.static(__dirname));

// Endpoint llamado desde el carrito cuando el cliente elige "Stripe (Tarjeta)"
app.post('/api/create-checkout-session', async (req, res) => {
  try {
    if (!stripe) {
      return res.status(500).json({
        error: 'Falta configurar STRIPE_SECRET_KEY en las variables de entorno de Railway.'
      });
    }

    const { order, successUrl, cancelUrl } = req.body || {};
    if (!order || !Array.isArray(order.items) || order.items.length === 0) {
      return res.status(400).json({ error: 'El pedido no contiene productos válidos.' });
    }

    // Convierte cada plato del carrito al formato de líneas de Stripe (en céntimos de euro)
    const lineItems = order.items.map((item) => ({
      price_data: {
        currency: 'eur',
        product_data: {
          name: item.name,
          description: `Recogida en El Pollo Dorado · Turno: ${order.pickupSlot || 'En 20 min'}`
        },
        unit_amount: Math.round(Number(item.price) * 100)
      },
      quantity: Number(item.qty) || 1
    }));

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const cleanSuccess = `${baseUrl}/?pago=ok&ticket=${encodeURIComponent(order.ticket || '')}`;
    const cleanCancel = `${baseUrl}/?pago=cancelado`;

    // Crea la sesión oficial alojada en Stripe Checkout
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: lineItems,
      customer_email: undefined,
      metadata: {
        ticket: order.ticket || '',
        customerName: order.customerName || '',
        phone: order.phone || '',
        pickupSlot: order.pickupSlot || '',
        notes: order.notes || ''
      },
      success_url: cleanSuccess,
      cancel_url: cleanCancel
    });

    return res.json({ url: session.url });
  } catch (error) {
    console.error('Error creando sesión de Stripe:', error);
    return res.status(500).json({ error: error.message || 'Error interno con Stripe' });
  }
});

// Cualquier ruta no estática devuelve index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Servidor de El Pollo Dorado escuchando en el puerto ${PORT}`);
});