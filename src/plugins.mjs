import {privateJson} from './private-json.mjs';

const ids = ['relay', 'telegram'];
export async function createPlugins(root, services, file = privateJson(root, 'plugins.json')) {
  const saved = await file.read();
  const state = Object.fromEntries(ids.map(id => [id, saved?.[id] === true]));
  let pending = Promise.resolve();
  const enabled = id => Object.hasOwn(state, id) && state[id];
  const status = () => ({...state});
  async function change(id, value) {
    if (!ids.includes(id) || typeof value !== 'boolean')
      throw Object.assign(Error('invalid_plugin'), {status:400, code:'invalid_plugin'});
    if (enabled(id) === value) return status();
    if (value) services[id].start();
    try { await file.write({...state, [id]:value}); }
    catch (error) {
      if (value) await services[id].stop();
      throw error;
    }
    state[id] = value;
    if (!value) await services[id].stop();
    return status();
  }
  return {
    status, enabled,
    start() {
      for (const id of ids) if (enabled(id)) {
        try { services[id].start(); }
        catch { state[id]=false; console.error('Could not start plugin:', id); }
      }
    },
    set(id, value) {
      const result = pending.then(() => change(id, value));
      pending = result.catch(() => {});
      return result;
    }
  };
}
