# EcoMonitor IoT — IFPA Bragança

Frontend estático: index.html, style.css, script.js, assets/. Não requer npm nem build. Extraia todos os arquivos na raiz do repositório GitHub Pages. Preserve a pasta assets. Abra index.html ou sirva localmente com `python -m http.server 8000` e acesse localhost:8000.

## MQTT
Em Configurações, use wss://broker.emqx.io:8084/mqtt, tópico maquete/ifpa/env-a7f29/telemetria e status maquete/ifpa/env-a7f29/status (exemplos compatíveis com firmware anterior). Altere o identificador no firmware e no frontend para evitar colisões. O ESP32 usa MQTT TCP porta 1883 para esse broker de teste; o navegador usa WSS. Clique Conectar. A biblioteca MQTT.js é carregada pela internet.

Payload esperado: {"temperatura":28.5,"umidade":72,"indiceUV":6.5,"gas":18}. Campos nulos aparecem como indisponíveis. gasRaw é opcional. Não converte lux ou ppm em UV ou percentual. Mensagens de status: online/offline. Telemetria retida é ignorada para não simular dados frescos. Sem mensagem nova por 15 segundos, o painel sinaliza dados desatualizados. O broker público não oferece privacidade nem autenticação de origem.

## Demonstração e histórico
O site abre em simulação, explicitamente identificada. Use Dados reais e conecte no formulário. Simulação automática a cada 3 segundos; edição manual em Configurações. Os últimos 150 registros ficam no navegador, identificados por origem, e podem ser filtrados, exportados e apagados. A simulação ocupa registros também; não é armazenamento permanente. Dados antigos em lux/ppm não são migrados automaticamente porque não têm conversão física válida. Senha MQTT não é persistida.

## Limites
Faixas de atenção são ilustrativas (gás 40/70%, UV 3/8; temperatura e umidade também têm limites demonstrativos). Não representam um alarme certificado. LDR não mede UV e MQ-2 não fornece concentração percentual real sem calibração. Foto da equipe fornecida pelo autor; logos extraídos do original; outras artes são SVG conceituais. O site não altera o firmware.

## Verificação sugerida
Abra em celular e desktop, navegue pelas cinco páginas, teste simulação/manual, histórico e exportação. Conecte o ESP32 e verifique dados reais. Desligue o ESP32 e confira o aviso após 15 segundos. Teste reconexão, carrossel por toque e navegação por teclado.


## Revisão visual e conexão
Carrossel compacto com máscara de degradê na foto, logo circular e sem botão de pausa. O painel inicial apresenta falha do broker separadamente de ausência de telemetria do ESP32. Em modo real, após 5 segundos sem mensagens, o painel sinaliza ausência de dados; a simulação não exibe erro de conexão. A simulação atualiza a cada segundo. As configurações MQTT e as chaves de armazenamento foram mantidas.


## Atualização da aba Dados

A página **Dados** agora inclui cards explicativos dos sensores **DHT11**, **LDR** e **MQ-2**, com imagens e breves descrições de função, conexão e tipo de saída.


## Temas claro e escuro
O botão no cabeçalho alterna a aparência de todas as páginas. A preferência é armazenada localmente (eco_theme); no primeiro acesso é usada a preferência do sistema. A transição de cores dura 320 ms e respeita a opção de movimento reduzido. Nenhuma configuração MQTT é alterada.
