import nodemailer from 'nodemailer';

export function createMailer(env) {
  if (!env.SMTP_USER || !env.SMTP_APP_PASSWORD) return null;
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {user: env.SMTP_USER, pass: env.SMTP_APP_PASSWORD},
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
