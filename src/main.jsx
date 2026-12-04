import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ProveedorSesion } from './lib/sesion.jsx';
import App from './App.jsx';
import RedDeErrores from './components/RedDeErrores.jsx';
import { BASE } from './lib/base.js';
import './styles.css';
import { aplicarAjustes, seguirAlSistema } from './lib/ajustes.js';
import { leerTraspaso } from './lib/traspaso.js';
import { sinBotonNetlify } from './lib/sinBotonNetlify.js';
import { actualizarSola } from './lib/actualizar.js';

// Quien llega desde la dirección vieja trae su sesión y sus ajustes.
leerTraspaso();

// Tema y tamaño de letra elegidos en Ajustes, antes de dibujar la app.
aplicarAjustes();
seguirAlSistema();

// Fuera el botón flotante de Netlify, que tapa el menú.
sinBotonNetlify();

// Versión nueva: se revisa al volver a la app y cada hora, y se recarga sola.
actualizarSola();

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RedDeErrores>
      <BrowserRouter basename={BASE.replace(/\/$/, '')}>
        <ProveedorSesion>
          <App />
        </ProveedorSesion>
      </BrowserRouter>
    </RedDeErrores>
  </React.StrictMode>
);
