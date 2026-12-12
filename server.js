// Servidor ligero en Node.js + Express para servir El Pollo Dorado,
// crear sesiones de Stripe Checkout y notificar pagos confirmados por Telegram
const express = require('express');
const path = require('path');
const Stripe = require('stripe');

const app = express();
const PORT = process.env.PORT || 3000;

// Inicializa Stripe usando la clave secreta configurada en Railway (STRIPE_SECRET_KEY)
const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
const stripe = stripeSecretKey ? new Stripe(stripeSecretKey) : null;

// Función auxiliar para enviar el aviso al grupo de Telegram
async function sendTelegramNotification(text) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!botToken || !chatId) {
    console.warn('Faltan TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID en las variables de Railway.');
    return;
  }

  const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: text
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Error enviando mensaje a Telegram: ${errText}`);
  }
}

// 1. WEBHOOK DE STRIPE (debe ir ANTES de express.json() para conservar el body en crudo)
app.post('/api/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!stripe) {
    return res.status(500).send('Stripe no está configurado.');
  }

  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  let event;
  try {
    if (webhookSecret) {
      event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
    } else {
      // Respaldo por si aún no se ha configurado STRIPE_WEBHOOK_SECRET
      event = JSON.parse(req.body.toString());
    }
  } catch (err) {
    console.error('Error verificando firma del webhook de Stripe:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  // Solo avisamos cuando el pago con tarjeta ha sido completado y cobrado
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;

    if (session.payment_status === 'paid') {
      const meta = session.metadata || {};
      const amountEur = ((session.amount_total || 0) / 100).toFixed(2);

      const messageLines = [
        '✅ PAGO CONFIRMADO · EL POLLO DORADO',
        `🧾 Ticket: ${meta.ticket || session.id}`,
        `👤 Cliente: ${meta.customerName || 'Cliente'} (${meta.phone || 'Sin teléfono'})`,
        `🕒 Recogida: ${meta.pickupSlot || 'En 20 min'}`,
        meta.itemsSummary ? `🍗 Pedido: ${meta.itemsSummary}` : null,
        meta.notes ? `📝 Notas: ${meta.notes}` : null,
        `💶 Total cobrado: ${amountEur} €`
      ].filter(Boolean);

      try {
        await sendTelegramNotification(messageLines.join('\n'));
        console.log(`Notificación de Telegram enviada para el ticket ${meta.ticket || session.id}`);
      } catch (tgError) {
        console.error('Error notificando por Telegram:', tgError);
      }
    }
  }

  res.json({ received: true });
});

// Middleware JSON para el resto de rutas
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

    const { order } = req.body || {};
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

    // Resumen compacto de platos para mostrar en el mensaje de Telegram (límite 500 chars en Stripe)
    const itemsSummary = order.items
      .map((item) => `${Number(item.qty) || 1}x ${item.name}`)
      .join(', ')
      .slice(0, 490);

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
        notes: order.notes || '',
        itemsSummary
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
