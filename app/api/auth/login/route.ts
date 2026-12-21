import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { UNT_BUSES } from "@/lib/mock-data";
import { hashPassword, safeCompareStrings, verifyPassword } from "@/lib/password";

const ADMIN_EMAIL = "miguelquesquenrodas@gmail.com";

export async function POST(req: NextRequest) {
  try {
    const { identifier, password } = await req.json();

    const cleanId = (identifier || "").trim().toLowerCase();
    const cleanPassword = (password || "").trim();

    if (!cleanId) {
      return NextResponse.json(
        {
          success: false,
          error: "Por favor ingrese su correo electrónico institucional o código UNT.",
        },
        { status: 400 }
      );
    }

    if (!cleanPassword) {
      return NextResponse.json(
        { success: false, error: "Por favor ingrese su contraseña." },
        { status: 400 }
      );
    }

    // 1. CONDUCTOR / ADMINISTRADOR OFICIAL (Verificado contra PostgreSQL o variable de entorno)
    if (
      cleanId === ADMIN_EMAIL ||
      cleanId.startsWith("miguelquesquen") ||
      cleanId === "admin" ||
      cleanId === "conductor"
    ) {
      const adminUser = await prisma.user.findFirst({
        where: {
          email: ADMIN_EMAIL,
          role: "ADMIN",
        },
      });

      const envAdminPass = process.env.ADMIN_PASSWORD?.trim();
      let isValidAdmin = false;

      if (adminUser?.password) {
        const check = verifyPassword(cleanPassword, adminUser.password);
        isValidAdmin = check.valid;
        if (check.valid && check.needsRehash) {
          await prisma.user.update({
            where: { id: adminUser.id },
            data: { password: hashPassword(cleanPassword) },
          });
        }
      }

      if (!isValidAdmin && envAdminPass) {
        isValidAdmin = safeCompareStrings(cleanPassword, envAdminPass);
      }

      if (isValidAdmin) {
        const bus = UNT_BUSES[0];
        return NextResponse.json({
          success: true,
          user: {
            id: adminUser?.id || "usr-miguel-01",
            role: "ADMIN",
            name: adminUser?.name || "Miguel",
            lastName: adminUser?.lastName || "Quesquén Rodas",
            identifier: ADMIN_EMAIL,
            email: ADMIN_EMAIL,
            subTitle: "Conductor & Administrador Oficial UNT",
            phone: adminUser?.phone || "948123456",
            busInfo: `${bus.unitNumber} (${bus.plateNumber})`,
          },
        });
      }

      return NextResponse.json(
        {
          success: false,
          error: "Contraseña de Administrador / Conductor incorrecta.",
        },
        { status: 401 }
      );
    }

    // 2. BUSCAR ESTUDIANTE EN LA BASE DE DATOS CENTRAL (PostgreSQL - Supabase)
    const student = await prisma.user.findFirst({
      where: {
        OR: [{ email: cleanId }, { code: cleanId }],
      },
    });

    if (!student) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Esta cuenta no está registrada en el sistema de movilidad. Para ingresar, primero debes crear tu cuenta de estudiante en 'Registrarse o Crear Cuenta'.",
        },
        { status: 404 }
      );
    }

    // 3. VALIDACIÓN ESTRICTA DE CONTRASEÑA DEL ESTUDIANTE (Cifrado scrypt)
    if (!student.password) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Esta cuenta aún no tiene una contraseña configurada. Use la opción '¿Olvidó su contraseña?' para crear su clave de acceso.",
        },
        { status: 401 }
      );
    }

    const passCheck = verifyPassword(cleanPassword, student.password);
    if (!passCheck.valid) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Contraseña incorrecta. Si la olvidó, use la opción '¿Olvidó su contraseña?' para recuperarla.",
        },
        { status: 401 }
      );
    }

    // Actualizar contraseñas antiguas en texto plano a hash scrypt de forma transparente
    if (passCheck.needsRehash) {
      await prisma.user.update({
        where: { id: student.id },
        data: { password: hashPassword(cleanPassword) },
      });
    }

    // 4. AUTENTICACIÓN EXITOSA
    return NextResponse.json({
      success: true,
      user: {
        id: student.id,
        role: student.role,
        name: `${student.name} ${student.lastName}`,
        lastName: student.lastName,
        identifier: student.email,
        studentCode: student.code || cleanId,
        subTitle: student.career || "Pregrado UNT",
        email: student.email,
        phone: student.phone || "999111222",
      },
    });
  } catch (error: any) {
    console.error("Error al iniciar sesión:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Ocurrió un error al verificar las credenciales en la base de datos.",
      },
      { status: 500 }
    );
  }
}
