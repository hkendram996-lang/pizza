const URL = 'https://api.deepseek.com/chat/completions';

export async function conDeepSeek(sistema, historial, herramientas, ejecutar) {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) throw new Error('Falta configurar DEEPSEEK_API_KEY');

  const messages = [{ role: 'system', content: sistema }, ...historial];
  const tools = herramientas.map(({ name, description, input_schema }) => ({
    type: 'function',
    function: { name, description, parameters: input_schema },
  }));

  for (let vuelta = 0; vuelta < 8; vuelta++) {
    const res = await fetch(URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
        thinking: { type: 'disabled' },
        max_tokens: 1024,
        messages,
        tools,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error('DeepSeek respondió HTTP ' + res.status);

    const { choices } = await res.json();
    const opcion = choices?.[0];
    const mensaje = opcion?.message;
    if (!mensaje || opcion.finish_reason === 'length') {
      throw new Error('DeepSeek devolvió una respuesta incompleta');
    }
    const llamadas = mensaje.tool_calls;
    if (!llamadas?.length) {
      const texto = mensaje.content?.trim();
      if (!texto) throw new Error('DeepSeek no devolvió texto');
      return texto;
    }

    messages.push({ role: 'assistant', content: mensaje.content ?? null, tool_calls: llamadas });
    for (const llamada of llamadas) {
      let resultado;
      try {
        const args = JSON.parse(llamada.function.arguments);
        if (!args || typeof args !== 'object' || Array.isArray(args)) {
          throw new Error('Argumentos inválidos');
        }
        resultado = await ejecutar(llamada.function.name, args);
      } catch (error) {
        resultado = { error: error.message };
      }
      messages.push({ role: 'tool', tool_call_id: llamada.id, content: JSON.stringify(resultado) });
    }
  }
  throw new Error('DeepSeek alcanzó el límite de llamadas a herramientas');
}
