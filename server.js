// Servidor ligero en Node.js + Express para servir El Pollo Dorado y crear pagos reales con Paycomet (Banco Sabadell)
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Credenciales de Paycomet configuradas en las variables de entorno de Railway
const PAYCOMET_API_KEY = process.env.PAYCOMET_API_KEY;
const PAYCOMET_TERMINAL = process.env.PAYCOMET_TERMINAL;
const PAYCOMET_API_URL = process.env.PAYCOMET_API_URL || 'https://rest.paycomet.com/v1/form';

app.use(express.json());

// Sirve los archivos estáticos de la carpeta actual (index.html, logopollodorado.jpeg, etc.)
app.use(express.static(__dirname));

// Endpoint llamado desde el carrito cuando el cliente pulsa "Pagar con tarjeta"
app.post('/api/paycomet/create-payment', async (req, res) => {
  try {
    if (!PAYCOMET_API_KEY || !PAYCOMET_TERMINAL) {
      return res.status(500).json({
        error: 'Falta configurar PAYCOMET_API_KEY o PAYCOMET_TERMINAL en las variables de entorno de Railway.'
      });
    }

    const { order } = req.body || {};
    if (!order || !Array.isArray(order.items) || order.items.length === 0) {
      return res.status(400).json({ error: 'El pedido no contiene productos válidos.' });
    }

    // Calcula el total en céntimos de euro (requisito de Paycomet)
    const totalEuros = order.items.reduce(
      (sum, item) => sum + (Number(item.price) * (Number(item.qty) || 1)),
      0
    );
    const amountCents = String(Math.round(totalEuros * 100));

    // Genera un identificador de pedido único alfanumérico para Paycomet
    const cleanTicket = String(order.ticket || 'PD').replace(/[^a-zA-Z0-9]/g, '');
    const orderRef = `${cleanTicket}-${Date.now().toString().slice(-6)}`;

    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const baseUrl = `${protocol}://${req.get('host')}`;
    const urlOk = `${baseUrl}/?pago=ok&ticket=${encodeURIComponent(order.ticket || '')}`;
    const urlKo = `${baseUrl}/?pago=cancelado`;

    // Petición a la API REST v1 de Paycomet para generar la URL del formulario de pago
    const response = await fetch(PAYCOMET_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'PAYCOMET-API-TOKEN': PAYCOMET_API_KEY
      },
      body: JSON.stringify({
        operationType: 1, // 1 = Autorización / Venta directa
        language: 'es',
        terminal: Number(PAYCOMET_TERMINAL),
        payment: {
          terminal: Number(PAYCOMET_TERMINAL),
          order: orderRef,
          amount: amountCents,
          currency: 'EUR',
          userInteraction: 1,
          secure: 1,
          productDescription: `Pedido ${order.ticket || ''} - El Pollo Dorado`,
          urlOk,
          urlKo
        }
      })
    });

    const data = await response.json();

    if (!response.ok || !data || !data.challengeUrl) {
      console.error('Respuesta de error de Paycomet:', data);
      return res.status(502).json({
        error: data?.errorCode ? `Error Paycomet (${data.errorCode})` : 'No se pudo generar la URL de pago en Paycomet.'
      });
    }

    return res.json({ url: data.challengeUrl });
  } catch (error) {
    console.error('Error creando sesión de Paycomet:', error);
    return res.status(500).json({ error: error.message || 'Error interno con Paycomet' });
  }
});

// Cualquier ruta no estática devuelve index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Servidor de El Pollo Dorado (Paycomet) escuchando en el puerto ${PORT}`);
});