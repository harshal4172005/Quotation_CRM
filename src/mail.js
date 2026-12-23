import nodemailer from 'nodemailer';

export function createMailer(env) {
  const host = env.SMTP_HOST || 'smtp.gmail.com';
  const password = env.SMTP_PASSWORD_B64
    ? Buffer.from(env.SMTP_PASSWORD_B64, 'base64').toString('utf8')
    : env.SMTP_APP_PASSWORD;
  if (!env.SMTP_USER || !password) return null;
  const transport = nodemailer.createTransport({
    host,
    port: 465,
    secure: true,
    auth: {user: env.SMTP_USER, pass: password},
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  return {
    verify: () => transport.verify(),
    async send({to, subject, text}) {
      const result = await transport.sendMail({
        from: {name: 'P3Q Operations', address: env.SMTP_USER},
        to: [{address: to}],
        subject,
        text,
      });
      if (!result.accepted.length) throw new Error('SMTP did not accept the recipient.');
    },
  };
}
