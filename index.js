require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const path = require('path');
const cors = require('cors'); // Import cors
const apiKeyAuth = require('./utils/auth'); // Import the auth middleware
const logger = require('./utils/logger'); // Import the logger

const app = express();
const port = process.env.PORT || 5000;

app.use(cors()); // Use cors middleware
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Serve the simple GUI
app.use(express.static(path.join(__dirname, 'views')));

// Serve the admin UI
app.use('/admin', express.static(path.join(__dirname, 'admin-ui')));

// API routes
const apiRoutes = require('./routes/api');

// Exclude the webhook from API key authentication
app.use('/api/webhook', apiRoutes);

// Protect all other API routes
app.use('/api', apiKeyAuth, apiRoutes);

app.listen(port, () => {
  logger.info(`Server is running on port ${port}`);
});