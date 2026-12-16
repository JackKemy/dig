// CAD MIX 本体
import { render } from 'preact';
import './ui/tokens.css';
import './ui/base.css';
import './ui/components.css';
import './app/app.css';
import { ToastProvider } from './ui/components/Overlay';
import { App } from './app/App';

render(<ToastProvider><App /></ToastProvider>, document.getElementById('app')!);
