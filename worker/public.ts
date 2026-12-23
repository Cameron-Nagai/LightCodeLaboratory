import { publicPage } from './publicPages';

// Before cutover the public site needs neither a database nor authentication keys.
export default {
  fetch(request: Request) {
    return publicPage(request, 'https://lightcodelaboratory.pages.dev/') ?? fetch(request);
  },
};
