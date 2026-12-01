import { createServer as createNetServer } from "node:net";
import { createServer as createHttpServer } from "node:http";

export async function startMockSmtp({ smtpPort = 0, httpPort = 0 } = {}) {
  const emails = [];
  const smtp = createNetServer((socket) => {
    let buffer = "";
    let dataLines = [];
    let receivingData = false;
    let authStage = 0;
    socket.setEncoding("utf8");
    socket.write("220 localhost ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (receivingData) {
          if (line === ".") {
            emails.push(dataLines.join("\n"));
            dataLines = [];
            receivingData = false;
            socket.write("250 Message accepted\r\n");
          } else {
            dataLines.push(line.startsWith("..") ? line.slice(1) : line);
          }

          continue;
        }
        const command = line.split(" ", 1)[0].toUpperCase();
        if (command === "EHLO" || command === "HELO") {
          socket.write("250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 10485760\r\n");
        } else if (command === "AUTH") {
          if (line.toUpperCase().startsWith("AUTH PLAIN ")) socket.write("235 Authentication successful\r\n");
          else {
            authStage = 1;
            socket.write("334 VXNlcm5hbWU6\r\n");
          }
        } else if (authStage === 1) {
          authStage = 2;
          socket.write("334 UGFzc3dvcmQ6\r\n");
        } else if (authStage === 2) {
          authStage = 0;
          socket.write("235 Authentication successful\r\n");
        } else if (command === "MAIL" || command === "RCPT" || command === "RSET" || command === "NOOP") {
          socket.write("250 OK\r\n");
        } else if (command === "DATA") {
          receivingData = true;
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (command === "QUIT") {
          socket.end("221 Bye\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
      }
    });
  });
  const emailApi = createHttpServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/emails") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    response.end(JSON.stringify({ emails }));
  });
  await Promise.all([
    new Promise((resolve, reject) => {
      smtp.once("error", reject);
      smtp.listen(smtpPort, "127.0.0.1", resolve);
    }),
    new Promise((resolve, reject) => {
      emailApi.once("error", reject);
      emailApi.listen(httpPort, "127.0.0.1", resolve);
    }),
  ]);
  return {
    smtpPort: smtp.address().port,
    httpPort: emailApi.address().port,
    emails,
    close: async () => {
      await Promise.all([
        new Promise((resolve) => smtp.close(resolve)),
        new Promise((resolve) => emailApi.close(resolve)),
      ]);
    },
  };
}

export function decodeQuotedPrintable(message) {
  return message
    .replace(/=\r?\n/g, "")
    .replace(/=([a-f\d]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}
