// Only explicitly supported message metadata can cross this service boundary.
// This also protects old snapshots containing chat bodies or attachment URLs.
function messageMetadata(snapshot) {
  const data = snapshot || {};
  const pick = (source, keys) => Object.fromEntries(
    keys.filter(key => typeof source?.[key] === 'string').map(key => [key, source[key]])
  );
  return {
    ...pick(data, ['id', 'conversation_id', 'message_type', 'sent_at']),
    is_deleted: data.is_deleted === true,
    sender: pick(data.sender, ['id', 'username', 'display_name']),
    event: data.event ? {
      ...pick(data.event, ['id', 'event_name']),
      host: pick(data.event.host, ['user_id', 'username']),
    } : null,
  };
}

module.exports = { messageMetadata };
