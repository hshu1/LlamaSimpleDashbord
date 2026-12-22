export function defaultAlias(filename) {
  return filename.replace(/\\/g, '/').replace(/\.gguf$/i, '');
}

export function modelAlias(model) {
  return model.apiAlias || defaultAlias(model.filename);
}

export function validateAlias(filename, alias, models) {
  if (alias && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(alias)) {
    return 'API 别名须以字母或数字开头，最多 128 位，可包含英文句点、下划线和短横线';
  }
  const id = (alias || defaultAlias(filename)).toLowerCase();
  if (id === 'default' || !id) return '请换一个 API 别名，default 为保留名称';
  const conflict = models.find(m => m.filename !== filename && modelAlias(m).toLowerCase() === id);
  return conflict ? '该 API 别名已被 ' + conflict.filename + ' 使用' : '';
}

export function runningAlias(status, filename) {
  if (!['RUNNING', 'STARTING'].includes(status?.status)) return '';
  if (status.mode === 'single') return status.activeModel === filename ? status.activeAlias : '';
  return status.routerModels?.find(m => m.filename === filename)?.id || '';
}
