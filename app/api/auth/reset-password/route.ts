import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { hashPassword } from "@/lib/password";
import { verifyAndConsumeOtp } from "@/lib/otp-store";

const ADMIN_EMAIL = "miguelquesquenrodas@gmail.com";

export async function POST(req: NextRequest) {
  try {
    const { identifier, studentCode, verificationCode, newPassword } = await req.json();

    const cleanId = (identifier || "").trim().toLowerCase();
    const cleanCode = (studentCode || "").trim();
    const cleanVerification = (verificationCode || "").trim();
    const cleanNewPass = (newPassword || "").trim();

    if (!cleanId) {
      return NextResponse.json(
        { success: false, error: "Ingrese su correo institucional." },
        { status: 400 }
      );
    }

    if (!cleanVerification || !/^\d{6}$/.test(cleanVerification)) {
      return NextResponse.json(
        {
          success: false,
          error: "Debe ingresar el código de verificación de 6 dígitos enviado a su correo.",
        },
        { status: 400 }
      );
    }

    if (!cleanNewPass || cleanNewPass.length < 6) {
      return NextResponse.json(
        {
          success: false,
          error: "La nueva contraseña debe tener al menos 6 caracteres.",
        },
        { status: 400 }
      );
    }

    const isAdmin =
      cleanId === ADMIN_EMAIL ||
      cleanId.startsWith("miguelquesquen");

    const targetEmail = isAdmin ? ADMIN_EMAIL : cleanId;

    // 1. Verificar el código OTP de 6 dígitos en el servidor (expiración + intentos + un solo uso)
    const otpCheck = await verifyAndConsumeOtp(targetEmail, cleanVerification);
    if (!otpCheck.valid) {
      return NextResponse.json(
        {
          success: false,
          error: otpCheck.error || "El código de verificación es incorrecto o ha expirado.",
        },
        { status: 400 }
      );
    }

    const hashedPassword = hashPassword(cleanNewPass);

    // 2. Actualizar contraseña de Administrador en PostgreSQL
    if (isAdmin) {
      await prisma.user.upsert({
        where: { email: ADMIN_EMAIL },
        update: { password: hashedPassword, role: "ADMIN" },
        create: {
          email: ADMIN_EMAIL,
          name: "Miguel",
          lastName: "Quesquén Rodas",
          role: "ADMIN",
          phone: "948123456",
          password: hashedPassword,
        },
      });

      return NextResponse.json({
        success: true,
        message: "Contraseña de Administrador actualizada exitosamente en la base de datos.",
      });
    }

    // 3. Actualizar contraseña de Estudiante en PostgreSQL
    const student = await prisma.user.findFirst({
      where: {
        OR: [
          { email: cleanId },
          ...(cleanCode ? [{ code: cleanCode }] : []),
        ],
      },
    });

    if (!student) {
      return NextResponse.json(
        {
          success: false,
          error:
            "No se encontró ningún estudiante registrado con ese correo o código.",
        },
        { status: 404 }
      );
    }

    await prisma.user.update({
      where: { id: student.id },
      data: { password: hashedPassword },
    });

    return NextResponse.json({
      success: true,
      message:
        "¡Tu contraseña ha sido restablecida con éxito en la base de datos! Ya puedes ingresar con tu nueva clave.",
    });
  } catch (error: any) {
    console.error("Error al restablecer contraseña:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Ocurrió un error al actualizar la contraseña en el servidor.",
      },
      { status: 500 }
    );
  }
}
