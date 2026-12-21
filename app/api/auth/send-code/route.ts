import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import prisma from "@/lib/prisma";
import { generateSecureOtp, storeOtpCode } from "@/lib/otp-store";

const ADMIN_EMAIL = "miguelquesquenrodas@gmail.com";

export async function POST(req: NextRequest) {
  try {
    const { email, studentCode } = await req.json();

    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanCode = (studentCode || "").trim();

    if (!cleanEmail) {
      return NextResponse.json(
        { success: false, error: "Debe ingresar su correo institucional." },
        { status: 400 }
      );
    }

    const isAdmin =
      cleanEmail === ADMIN_EMAIL ||
      cleanEmail.startsWith("miguelquesquen");

    if (!isAdmin && !cleanEmail.endsWith("@unitru.edu.pe")) {
      return NextResponse.json(
        {
          success: false,
          error: "Solo se permite el envío de códigos a correos institucionales (@unitru.edu.pe).",
        },
        { status: 400 }
      );
    }

    const targetEmail = isAdmin ? ADMIN_EMAIL : cleanEmail;

    // Verificar que la cuenta realmente exista en PostgreSQL antes de emitir código
    if (!isAdmin) {
      if (!cleanCode) {
        return NextResponse.json(
          { success: false, error: "Ingrese su código de matrícula UNT para verificar su identidad." },
          { status: 400 }
        );
      }

      const student = await prisma.user.findFirst({
        where: {
          email: targetEmail,
          code: cleanCode,
        },
      });

      if (!student) {
        return NextResponse.json(
          {
            success: false,
            error: "No se encontró ninguna cuenta registrada que coincida con ese correo institucional y código UNT.",
          },
          { status: 404 }
        );
      }
    }

    // Generar código criptográficamente seguro de 6 dígitos y almacenarlo cifrado en servidor
    const code = generateSecureOtp();
    await storeOtpCode(targetEmail, code, 10 * 60 * 1000);

    const rawSmtpUser =
      process.env.GMAIL_USER ||
      process.env.SMTP_USER ||
      process.env.EMAIL_USER ||
      ADMIN_EMAIL;

    const rawSmtpPass =
      process.env.GMAIL_APP_PASSWORD ||
      process.env.SMTP_PASS ||
      process.env.EMAIL_PASS;

    const smtpHost = process.env.SMTP_HOST;
    const smtpPort = parseInt(process.env.SMTP_PORT || "465", 10);

    const smtpUser = (rawSmtpUser || "").trim().toLowerCase();
    const smtpPass = (rawSmtpPass || "").replace(/[^a-zA-Z]/g, "").toLowerCase();

    if (!rawSmtpPass || (!smtpHost && smtpPass.length !== 16)) {
      return NextResponse.json(
        {
          success: false,
          error: "El servicio de envío de correos no está configurado correctamente en el servidor.",
        },
        { status: 503 }
      );
    }

    try {
      const transportConfig = smtpHost
        ? {
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: { user: smtpUser, pass: rawSmtpPass.trim() },
        }
        : {
          host: "smtp.gmail.com",
          port: 465,
          secure: true,
          auth: { user: smtpUser, pass: smtpPass },
        };

      const transporter = nodemailer.createTransport(transportConfig);

      await transporter.sendMail({
        from: `"Sistema de Movilidad UNT" <${smtpUser}>`,
        to: targetEmail,
        subject: `${code} es tu código de confirmación UNT`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 540px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
            <div style="background: #0f172a; padding: 24px; text-align: center; border-bottom: 3px solid #d97706;">
              <h1 style="color: #ffffff; font-size: 18px; margin: 0 0 6px 0; text-transform: uppercase; letter-spacing: 1px;">Universidad Nacional de Trujillo</h1>
              <p style="color: #94a3b8; font-size: 13px; margin: 0;">Sistema de Transporte y Movilidad Universitaria (OGBU)</p>
            </div>
            <div style="padding: 28px 24px;">
              <h2 style="color: #1e293b; font-size: 16px; margin: 0 0 12px 0;">Código de Verificación de Seguridad</h2>
              <p style="color: #475569; font-size: 14px; line-height: 1.5; margin: 0 0 20px 0;">
                Hemos recibido una solicitud para restablecer la contraseña de su cuenta vinculada al correo <strong>${targetEmail}</strong>.
              </p>
              <div style="background: #f8fafc; border: 2px dashed #cbd5e1; border-radius: 10px; padding: 18px; text-align: center; margin-bottom: 22px;">
                <span style="font-size: 12px; font-weight: 600; color: #64748b; letter-spacing: 1px; text-transform: uppercase; display: block; margin-bottom: 6px;">Su código de 6 dígitos:</span>
                <span style="font-family: monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #d97706;">${code}</span>
                <span style="display: block; font-size: 11px; color: #94a3b8; margin-top: 8px;">Válido durante los próximos 10 minutos</span>
              </div>
              <p style="color: #64748b; font-size: 12px; line-height: 1.4; margin: 0;">
                Digite este código en la pantalla de recuperación. Si usted no solicitó este cambio, ignore este mensaje.
              </p>
            </div>
            <div style="background: #f1f5f9; padding: 14px 24px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0;">
              © 2026 Universidad Nacional de Trujillo — Trujillo, La Libertad, Perú.
            </div>
          </div>
        `,
      });
    } catch (err: any) {
      console.error("Error al enviar email vía Nodemailer:", err?.message || err);
      return NextResponse.json(
        {
          success: false,
          error: "No se pudo despachar el correo de verificación. Intente nuevamente más tarde o contacte al administrador.",
        },
        { status: 500 }
      );
    }

    // NUNCA devolver el código OTP ni fragmentos de credenciales en la respuesta HTTP
    return NextResponse.json({
      success: true,
      emailSent: true,
      message: `Código de verificación enviado exitosamente a ${targetEmail}. Revise su bandeja de entrada o spam.`,
    });
  } catch (error: any) {
    console.error("Error en POST /api/auth/send-code:", error);
    return NextResponse.json(
      { success: false, error: "Ocurrió un error al procesar la solicitud." },
      { status: 500 }
    );
  }
}
