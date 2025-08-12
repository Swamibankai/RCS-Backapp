
const express = require('express');
const router = express.Router();
const { google } = require('googleapis');
const rbmApiHelper = require('@google/rcsbusinessmessaging');
const fs = require('fs');
const path = require('path');
const os = require('os');
const multer = require('multer');
const db = require('../utils/db'); // Import the new db utility
const logger = require('../utils/logger'); // Import the logger

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadPath = path.join(__dirname, '..', 'uploads');
    fs.mkdirSync(uploadPath, { recursive: true }); // Ensure the upload directory exists
    cb(null, uploadPath);
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + '-' + file.originalname);
  }
});

const upload = multer({ storage: storage });

let clients = [];

function sendToAllClients(data) {
  clients.forEach(client => client.res.write(`data: ${JSON.stringify(data)}\n\n`));
}

// --- Service Account Key Endpoints ---
router.get('/service-account-keys', async (req, res) => {
  await db.read();
  res.json(db.data.serviceAccountKeys);
});

router.post('/service-account-keys', async (req, res) => {
  const newKey = req.body;
  if (!newKey.id || !newKey.keyValue || !newKey.creationDate || !newKey.status) {
    return res.status(400).json({ message: 'Missing required fields: id, keyValue, creationDate, status' });
  }
  await db.read();
  if (db.data.serviceAccountKeys.some(key => key.id === newKey.id)) {
    return res.status(409).json({ message: 'Key with this ID already exists.' });
  }
  db.data.serviceAccountKeys.push(newKey);
  await db.write();
  res.status(201).json(newKey);
});

router.delete('/service-account-keys/:id', async (req, res) => {
  const { id } = req.params;
  await db.read();
  const initialLength = db.data.serviceAccountKeys.length;
  db.data.serviceAccountKeys = db.data.serviceAccountKeys.filter(key => key.id !== id);
  if (db.data.serviceAccountKeys.length < initialLength) {
    await db.write();
    res.status(204).send(); // No Content
  } else {
    res.status(404).json({ message: 'Key not found' });
  }
});

// Endpoint to update Google RCS Configuration
router.put('/google-rcs-config', (req, res) => {
  const updatedConfig = req.body;
  logger.info('Received request to update Google RCS Config:', updatedConfig);
  // In a real application, you would update your database here
  // For now, we'll just return a success message
  res.json({ success: true, message: 'Google RCS Configuration updated successfully (in-memory).', data: updatedConfig });
});

// --- Partner User Endpoints ---
router.get('/partner-users', async (req, res) => {
  await db.read();
  res.json(db.data.partnerUsers);
});

router.post('/partner-users', async (req, res) => {
  const newUser = req.body;
  if (!newUser.id || !newUser.email || !newUser.role) {
    return res.status(400).json({ message: 'Missing required fields: id, email, role' });
  }
  await db.read();
  if (db.data.partnerUsers.some(u => u.id === newUser.id || u.email === newUser.email)) {
    return res.status(409).json({ message: 'User with this ID or email already exists.' });
  }
  db.data.partnerUsers.push(newUser);
  await db.write();
  res.status(201).json(newUser);
});

router.put('/partner-users/:id', async (req, res) => {
  const { id } = req.params;
  const updatedUser = req.body;
  await db.read();
  const userIndex = db.data.partnerUsers.findIndex(u => u.id === id);
  if (userIndex > -1) {
    db.data.partnerUsers[userIndex] = { ...db.data.partnerUsers[userIndex], ...updatedUser };
    await db.write();
    res.json(db.data.partnerUsers[userIndex]);
  } else {
    res.status(404).json({ message: 'User not found' });
  }
});

router.delete('/partner-users/:id', async (req, res) => {
  const { id } = req.params;
  await db.read();
  const initialLength = db.data.partnerUsers.length;
  db.data.partnerUsers = db.data.partnerUsers.filter(u => u.id !== id);
  if (db.data.partnerUsers.length < initialLength) {
    await db.write();
    res.status(204).send(); // No Content
  } else {
    res.status(404).json({ message: 'User not found' });
  }
});

// A simple endpoint to check the server status
router.get('/status', (req, res) => {
  res.json({ status: 'ok' });
});

// NEW: Simple test endpoint
router.get('/test', (req, res) => {
  logger.info('Test endpoint hit!');
  res.status(200).send('OK');
});

// Endpoint to get analytics menu data
router.get('/analytics/menu', (req, res) => {
  const analyticsDataPath = path.join(__dirname, '..', 'analytics-data.json');
  fs.readFile(analyticsDataPath, 'utf8', (err, data) => {
    if (err) {
      logger.error('Error reading analytics data file:', err);
      res.status(500).json({ error: 'Failed to read analytics data' });
      return;
    }
    res.json(JSON.parse(data));
  });
});

// Endpoint to get messages data
router.get('/analytics/messages', async (req, res) => {
    await db.read();
    let messages = db.data.messages;
    const { agentId, startDate, endDate, status } = req.query;

    // Filter by agentId if provided
    if (agentId) {
      messages = messages.filter(msg => msg.agentId === agentId);
    }

    // Filter by date range
    const start = startDate ? new Date(startDate) : null;
    const end = endDate ? new Date(endDate) : null;

    if (start || end) {
      messages = messages.filter(msg => {
      const msgDate = new Date(msg.timestamp);
      return (!start || msgDate >= start) && (!end || msgDate <= end);
    });
    }

    // Filter by status if provided
    if (status) {
      messages = messages.filter(msg => msg.status === status);
    }

    res.json(messages);
});

// Endpoint to connect with the AI Studio app
router.post('/connect', (req, res) => {
  // We will add the logic to connect with the Google RCS API here
  res.json({ message: 'Connected to the server' });
});

// Endpoint to send a message
router.post('/send-message', async (req, res) => {
  const { msisdn, message, richCardData, carouselData, agentId } = req.body;

  let credentials;
  try {
    credentials = require('../credentials.json');
    logger.info('Credentials loaded successfully.');
  } catch (credError) {
    logger.error('Error loading credentials.json:', credError);
    res.status(500).json({ success: false, error: 'Failed to load credentials.' });
    return;
  }

  const homeDir = os.homedir();
  const certPath = path.join(homeDir, 'ZscalerRootCertificate.crt');
  const cert = fs.readFileSync(certPath);

  google.options({ ca: cert });

  try {
    let messagePayload;
    let messageTextForStore = message; // Default to plain message text

    if (richCardData && richCardData.contentMessage && richCardData.contentMessage.richCard) {
      messagePayload = {
        msisdn: msisdn,
        richCard: richCardData.contentMessage.richCard, // Correctly extract the richCard object
      };
      messageTextForStore = 'Rich Card Sent'; // Update text for store
    } else if (carouselData && carouselData.contentMessage && carouselData.contentMessage.carousel) {
      messagePayload = {
        msisdn: msisdn,
        carousel: carouselData.contentMessage.carousel, // Correctly extract the carousel object
      };
      messageTextForStore = 'Carousel Sent'; // Update text for store
    } else {
      messagePayload = {
        msisdn: msisdn,
        messageText: message,
      };
    }

    const response = await rbmApiHelper.sendMessage(messagePayload);
    // Add message to store
    const newMessageId = `msg_${Date.now()}`;
    await db.read();
    db.data.messages.push({
      messageId: newMessageId,
      msisdn: msisdn,
      text: messageTextForStore, // Use updated text for store
      status: 'SENT',
      timestamp: new Date().toISOString(),
      agentId: agentId // Store agentId with the message
    });
    await db.write();
    res.json({ success: true, data: response.data, messageId: newMessageId });
  } catch (error) {
    logger.error('Error during RBM API call:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Endpoint to receive messages from the RCS platform
router.post('/webhook', async (req, res) => {
  const payload = req.body;
  logger.info('Received RBM webhook payload:', JSON.stringify(payload, null, 2));

  if (payload.messageDeliveryReport) {
    const report = payload.messageDeliveryReport;
    logger.info(`Message Delivery Report for MSISDN: ${report.msisdn}`);
    logger.info(`Message ID: ${report.messageId}`);
    logger.info(`Delivery Status: ${report.deliveryStatus}`);
    await db.read();
    const message = db.data.messages.find(m => m.messageId === report.messageId);
    if (message) {
      message.status = report.reportStatus;
      await db.write();
    }
    sendToAllClients({ type: 'delivery_report', data: report });
    logger.info('SSE: Delivery report event pushed:', report); // Debug log

    // --- Enhanced Delivery Report Handling ---
    switch (report.reportStatus) {
      case 'DELIVERED':
        logger.info(`Message ${report.messageId} was successfully delivered.`);
        // Add your custom logic here for delivered messages, e.g., update a database, send a notification
        break;
      case 'READ':
        logger.info(`Message ${report.messageId} was read by the user.`);
        // Add your custom logic here for read messages, e.g., mark as read in your system
        break;
      case 'FAILED':
        logger.error(`Message ${report.messageId} failed to deliver. Reason: ${report.failureReason}`);
        // Add your custom logic here for failed messages, e.g., retry sending, alert an admin
        break;
      case 'SENT':
        logger.info(`Message ${report.messageId} was sent to the device.`);
        // Initial status, often followed by DELIVERED or FAILED
        break;
      default:
        logger.info(`Unhandled delivery status for message ${report.messageId}: ${report.reportStatus}`);
        break;
    }
    // --- End of Enhanced Delivery Report Handling ---

    if (report.deliveryReport === 'FAILED') { // This condition seems redundant with reportStatus check, but keeping for original logic
      logger.info(`Failure Reason: ${report.failureReason}`);
    }
  } else if (payload.deviceCapabilityUpdate) {
    const update = payload.deviceCapabilityUpdate;
    logger.info(`Device Capability Update for MSISDN: ${update.msisdn}`);
    logger.info(`Capabilities: ${update.capabilities.join(', ')}`);
  } else if (payload.message) {
    const incomingMessage = payload.message;
    logger.info(`Incoming Message from MSISDN: ${incomingMessage.msisdn}`);
    logger.info(`Message Text: ${incomingMessage.text}`);

    // --- Enhanced Incoming Message Handling ---
    let credentials;
    try {
      credentials = require('../credentials.json');
      logger.info('Credentials loaded successfully for webhook response.');
    } catch (credError) {
      logger.error('Error loading credentials.json for webhook response:', credError);
      return res.status(500).json({ success: false, error: 'Failed to load credentials for webhook response.' });
    }

    const homeDir = os.homedir();
    const certPath = path.join(homeDir, 'ZscalerRootCertificate.crt');
    const cert = fs.readFileSync(certPath);
    google.options({ ca: cert });

    try {
      rbmApiHelper.initRbmApi(credentials, rbmApiHelper.REGION_US);
      // Determine agentId for incoming message. This is a simplification.
      // In a real scenario, you might need to parse the agent ID from the webhook URL or payload.
      const agentIdForIncomingMessage = 'panamax_e5qiw4pk_agent'; // Default to first agent for now

      rbmApiHelper.setAgentId(agentIdForIncomingMessage);
      logger.info('RBM API initialized successfully for webhook response.');
      logger.info(`Setting RBM Agent ID to: ${agentIdForIncomingMessage} for webhook response.`);

      const incomingText = incomingMessage.text.toLowerCase();
      let responseText = '';

      if (incomingText.includes('hi') || incomingText.includes('hello')) {
        responseText = 'Hello there! How can I help you today?';
      } else if (incomingText.includes('help')) {
        responseText = 'I can assist with account inquiries, product information, or connecting you to support. What do you need help with?';
      } else if (incomingText.includes('status')) {
        responseText = 'All systems are operational.';
      } else {
        responseText = `You said: "${incomingMessage.text}". I'm still learning, please try "help" or "hi".`;
      }

      const responseMessageId = `resp_${Date.now()}`;
      await rbmApiHelper.sendMessage({
        msisdn: incomingMessage.msisdn,
        messageText: responseText,
      });
      await db.read();
      db.data.messages.push({
        messageId: responseMessageId,
        msisdn: incomingMessage.msisdn,
        text: responseText,
        status: 'SENT',
        timestamp: new Date().toISOString(),
        agentId: agentIdForIncomingMessage // Store agentId with the message
      });
      await db.write();
      logger.info(`Successfully sent response to ${incomingMessage.msisdn}: "${responseText}"`);
      sendToAllClients({ type: 'incoming_message', data: incomingMessage });
      logger.info('SSE: Incoming message event pushed:', incomingMessage); // Debug log
    } catch (error) {
      logger.error('Error sending response:', error);
    }
    // --- End of Enhanced Incoming Message Handling ---

  } else {
    logger.info('Unknown RBM webhook type received.');
  }

  res.sendStatus(200);
});

// Endpoint to check RCS capability of an MSISDN
router.post('/check-rcs-capability', async (req, res) => {
  const { msisdn, agentId } = req.body; // Accept agentId

  if (!msisdn) {
    return res.status(400).json({ success: false, error: 'MSISDN is required.' });
  }

  let credentials;
  try {
    credentials = require('../credentials.json');
    logger.info('Credentials loaded successfully for capability check.');
  } catch (credError) {
    logger.error('Error loading credentials.json for capability check:', credError);
    res.status(500).json({ success: false, error: 'Failed to load credentials for capability check.' });
    return;
  }

  const homeDir = os.homedir();
  const certPath = path.join(homeDir, 'ZscalerRootCertificate.crt');
  const cert = fs.readFileSync(certPath);
  google.options({ ca: cert });

  logger.info('Attempting RBM API initialization for capability check...');
  try {
    rbmApiHelper.initRbmApi(credentials, rbmApiHelper.REGION_US);
    // Use the provided agentId for capability check if available, otherwise default
    const agentIdForCapabilityCheck = agentId || 'panamax_e5qiw4pk_agent';
    rbmApiHelper.setAgentId(agentIdForCapabilityCheck);
    logger.info('RBM API initialized successfully for capability check.');
    logger.info(`Setting RBM Agent ID to: ${agentIdForCapabilityCheck} for capability check.`);
  } catch (initError) {
    logger.error('Error during RBM API initialization or agent ID setting for capability check:', initError);
    res.status(500).json({ success: false, error: 'RBM API initialization failed for capability check: ' + initError.message });
    return;
  }

  try {
    // Corrected function name: rbmApiHelper.checkCapability
    const capability = await rbmApiHelper.checkCapability(msisdn);
    res.json({ success: true, msisdn, isRcsCapable: capability });
  } catch (error) {
    logger.error('Error checking RCS capability:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Endpoint to update partner information
router.put('/partner-info', (req, res) => {
  const updatedPartnerInfo = req.body;
  logger.info('Received request to update partner info:', updatedPartnerInfo);
  // In a real application, you would update your database here
  // For now, we'll just return a success message
  res.json({ success: true, message: 'Partner information updated successfully (in-memory).', data: updatedPartnerInfo });
});

// --- Agent Endpoints ---
router.post('/agents', async (req, res) => {
  try {
    const { displayName, brandId } = req.body;

    let credentials;
    try {
      credentials = require('../credentials.json');
      logger.info('Credentials loaded successfully for agent creation.');
    } catch (credError) {
      logger.error('Error loading credentials.json for agent creation:', credError);
      return res.status(500).json({ success: false, error: 'Failed to load credentials for agent creation.' });
    }

    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/businesscommunications'],
    });
    logger.info('GoogleAuth client initialized.');

    const authClient = await auth.getClient();
    logger.info('Auth client obtained.');

    const businesscommunications = google.businesscommunications({
      version: 'v1',
      auth: authClient,
    });
    logger.info('Business Communications API client initialized.');

    const agentPayload = {
      displayName,
      rbmAgent: {
        brandId,
      },
    };
    logger.info('Agent payload prepared:', agentPayload);

    const response = await businesscommunications.agents.create({
      requestBody: agentPayload,
    });
    logger.info('Agent creation response received.', response.data);

    const newAgentFromApi = { ...response.data, id: response.data.name.split('/').pop() };
    await db.read();
    db.data.agents.push(newAgentFromApi);
    await db.write();
    logger.info('Agent saved to local DB.', newAgentFromApi);

    res.status(201).json(newAgentFromApi);
  } catch (error) {
    logger.error('Error creating agent with Google API:', error.response ? error.response.data.error : error.message);
    res.status(500).json({
      error: 'Failed to create agent via Google API.', 
      details: error.response ? error.response.data.error : { message: error.message }
    });
  }
});

router.get('/agents', async (req, res) => {
  await db.read();
  res.json(db.data.agents);
});

router.put('/agents/:id', async (req, res) => {
  const { id } = req.params;
  const updatedAgent = req.body;
  await db.read();
  const agentIndex = db.data.agents.findIndex(a => a.id === id);
  if (agentIndex > -1) {
    db.data.agents[agentIndex] = { ...db.data.agents[agentIndex], ...updatedAgent };
    await db.write();
    res.json(db.data.agents[agentIndex]);
  } else {
    res.status(404).json({ message: 'Agent not found' });
  }
});

router.delete('/agents/:id', async (req, res) => {
  const { id } = req.params;
  await db.read();
  const initialLength = db.data.agents.length;
  db.data.agents = db.data.agents.filter(a => a.id !== id);
  if (db.data.agents.length < initialLength) {
    await db.write();
    res.status(204).send(); // No Content
  } else {
    res.status(404).json({ message: 'Agent not found' });
  }
});

// --- Brand Endpoints ---
router.post('/brands', async (req, res) => {
  try {
    const { displayName, companyName, description, website, contactEmail } = req.body;

    let credentials;
    try {
      credentials = require('../credentials.json');
      logger.info('Credentials loaded successfully for brand creation.');
    } catch (credError) {
      logger.error('Error loading credentials.json for brand creation:', credError);
      return res.status(500).json({ success: false, error: 'Failed to load credentials for brand creation.' });
    }

    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/businesscommunications'],
    });
    logger.info('GoogleAuth client initialized for brand creation.');

    const authClient = await auth.getClient();
    logger.info('Auth client obtained for brand creation.');

    const businesscommunications = google.businesscommunications({
      version: 'v1',
      auth: authClient,
    });
    logger.info('Business Communications API client initialized for brand creation.');

    const brandPayload = {
      displayName,
      company: companyName,
      description,
      website,
      contact: {
        email: contactEmail,
      },
    };
    logger.info('Brand payload prepared:', brandPayload);

    const response = await businesscommunications.brands.create({
      requestBody: brandPayload,
    });
    logger.info('Brand creation response received.', response.data);

    const newBrandFromApi = { ...response.data, id: response.data.name.split('/').pop() };
    await db.read();
    db.data.brands.push(newBrandFromApi);
    await db.write();
    logger.info('Brand saved to local DB.', newBrandFromApi);

    res.status(201).json(newBrandFromApi);
  } catch (error) {
    logger.error('Error creating brand with Google API:', error.response ? error.response.data.error : error.message);
    res.status(500).json({
      error: 'Failed to create brand via Google API.', 
      details: error.response ? error.response.data.error : { message: error.message }
    });
  }
});

router.get('/brands', async (req, res) => {
  await db.read();
  res.json(db.data.brands);
});

router.put('/brands/:id', async (req, res) => {
  const { id } = req.params;
  await db.read();
  const brandIndex = db.data.brands.findIndex(b => b.id === id);
  if (brandIndex > -1) {
    db.data.brands[brandIndex] = { ...db.data.brands[brandIndex], ...req.body };
    await db.write();
    res.json(db.data.brands[brandIndex]);
  } else {
    res.status(404).json({ message: 'Brand not found' });
  }
});

router.delete('/brands/:id', async (req, res) => {
  const { id } = req.params;
  await db.read();
  const initialLength = db.data.brands.length;
  db.data.brands = db.data.brands.filter(b => b.id !== id);
  if (db.data.brands.length < initialLength) {
    await db.write();
    res.status(204).send(); // No Content
  } else {
    res.status(404).json({ message: 'Agent not found' });
  }
});

// --- Device Endpoints ---
router.post('/devices', async (req, res) => {
  const { phoneNumber, agentId } = req.body; // Accept agentId

  if (!phoneNumber) {
    return res.status(400).json({ success: false, error: 'Phone number is required.' });
  }

  let credentials;
  try {
    credentials = require('../credentials.json');
    logger.info('Credentials loaded successfully for device add.');
  } catch (credError) {
    logger.error('Error loading credentials.json for device add:', credError);
    res.status(500).json({ success: false, error: 'Failed to load credentials for device add.' });
    return;
  }

  const homeDir = os.homedir();
  const certPath = path.join(homeDir, 'ZscalerRootCertificate.crt');
  const cert = fs.readFileSync(certPath);
  google.options({ ca: cert });

  try {
    // Corrected function name: rbmApiHelper.checkCapability
    const isRcsCapable = await rbmApiHelper.checkCapability(phoneNumber);
    if (!isRcsCapable) {
      return res.status(400).json({ success: false, error: 'MSISDN is not RCS capable.' });
    }

    const newDevice = { id: `device_${Date.now()}`, phoneNumber, submittedDate: new Date().toLocaleDateString(), status: 'Ready to test', agentId: agentId }; // Store agentId
    await db.read();
    db.data.devices.push(newDevice);
    await db.write();
    res.status(201).json(newDevice);
  } catch (error) {
    logger.error('Error adding device or checking capability:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/devices', async (req, res) => {
  await db.read();
  res.json(db.data.devices);
});

router.delete('/devices/:id', async (req, res) => {
  const { id } = req.params;
  await db.read();
  const initialLength = db.data.devices.length;
  db.data.devices = db.data.devices.filter(d => d.id !== id);
  if (db.data.devices.length < initialLength) {
    await db.write();
    res.status(204).send(); // No Content
  } else {
    res.status(404).json({ message: 'Agent not found' });
  }
});

// New endpoint for analytics data
router.get('/analytics', async (req, res) => {
  const { startDate, endDate, agentId } = req.query;
  await db.read();
  let messages = db.data.messages;

  // Filter by agentId if provided
  if (agentId) {
    messages = messages.filter(msg => msg.agentId === agentId);
  }

  // Filter by date range
  const start = startDate ? new Date(startDate) : null;
  const end = endDate ? new Date(endDate) : null;

  if (start || end) {
    messages = messages.filter(msg => {
      const msgDate = new Date(msg.timestamp);
      return (!start || msgDate >= start) && (!end || msgDate <= end);
    });
  }

  // Calculate aggregated metrics
  const totalSent = messages.length;
  const totalDelivered = messages.filter(msg => msg.status === 'DELIVERED').length;
  const totalRead = messages.filter(msg => msg.status === 'READ').length;
  const totalFailed = messages.filter(msg => msg.status === 'FAILED').length;

  const deliveryRate = totalSent > 0 ? (totalDelivered / totalSent) * 100 : 0;
  const readRate = totalDelivered > 0 ? (totalRead / totalDelivered) * 100 : 0;
  const failedRate = totalSent > 0 ? (totalFailed / totalSent) * 100 : 0;

  // Calculate daily counts for graph
  const dailyData = {};
  messages.forEach(msg => {
    const date = new Date(msg.timestamp).toISOString().split('T')[0]; // YYYY-MM-DD
    if (!dailyData[date]) {
      dailyData[date] = { Sent: 0, Delivered: 0, Read: 0 };
    }
    if (msg.status === 'SENT') dailyData[date].Sent++;
    if (msg.status === 'DELIVERED') dailyData[date].Delivered++;
    if (msg.status === 'READ') dailyData[date].Read++;
  });

  // Convert dailyData to an array for charting
  const chartData = Object.keys(dailyData).sort().map(date => ({
    date: date,
    ...dailyData[date]
  }));

  res.json({
    totalSent,
    totalDelivered,
    totalRead,
    totalFailed,
    deliveryRate: deliveryRate.toFixed(2),
    readRate: readRate.toFixed(2),
    failedRate: failedRate.toFixed(2),
    chartData,
  });
});


// New endpoint for analytics settings
router.put('/analytics/settings', (req, res) => {
  const updatedSettings = req.body;
  logger.info('Received request to update analytics settings:', updatedSettings);
  // In a real application, you would update your database here
  // For now, we'll just return a success message
  res.json({ success: true, message: 'Partner information updated successfully (in-memory).', data: updatedSettings });
});

// New endpoint for image uploads
router.post('/upload/image', upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No file uploaded.' });
  }
  // Construct the URL for the uploaded image
  const imageUrl = `/uploads/${req.file.filename}`;
  res.json({ success: true, imageUrl: imageUrl });
});

module.exports = router;

// SSE endpoint for real-time updates
router.get('/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const clientId = Date.now();
  const newClient = {
    id: clientId,
    res
  };
  clients.push(newClient);
  logger.info(`Client ${clientId} connected`);

  req.on('close', () => {
    clients = clients.filter(client => client.id !== clientId);
    logger.info(`Client ${clientId} disconnected`);
  });
});
