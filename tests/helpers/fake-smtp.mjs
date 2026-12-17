import net from 'node:net';

export function startFakeSmtp() {
  const received = [];
  const server = net.createServer((socket) => {
    socket.write('220 fake.smtp ESMTP\r\n');
    let buffer = '';
    let inData = false;
    let dataLines = [];
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index = buffer.indexOf('\r\n');
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            received.push({ data: dataLines.join('\r\n') });
            dataLines = [];
            socket.write('250 2.0.0 queued\r\n');
          } else {
            dataLines.push(line);
          }
        } else {
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO')) {
            socket.write('250-fake.smtp\r\n250 AUTH PLAIN LOGIN\r\n');
          } else if (upper.startsWith('AUTH PLAIN')) {
            socket.write('235 2.7.0 authenticated\r\n');
          } else if (upper.startsWith('MAIL FROM')) {
            received.push({ from: line });
            socket.write('250 2.1.0 ok\r\n');
          } else if (upper.startsWith('RCPT TO')) {
            received.push({ to: line });
            socket.write('250 2.1.5 ok\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            socket.write('354 go ahead\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 bye\r\n');
            socket.end();
          } else {
            socket.write('250 ok\r\n');
          }
        }
        index = buffer.indexOf('\r\n');
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, received });
    });
  });
}
