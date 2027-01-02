import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './assets/fonts/fonts.css'; // not from index.css: Tailwind would leave its paths as they are
import './index.css';
import { setUpApp } from './utils/installApp.js';

setUpApp();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
