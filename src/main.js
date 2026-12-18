import { mount } from 'svelte';
import './styles.css';

const structure = /^\/estructura\/?$/.test(location.pathname);
const page = structure ? import('./Structure.svelte') : import('./App.svelte');
page.then(({default: App}) => mount(App, {target: document.getElementById('app')}));
