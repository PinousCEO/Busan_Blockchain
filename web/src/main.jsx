import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles.css';
import './styles-ops.css';
import './theme-air.css';
import './polish.css';
import './next.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(<App />);
