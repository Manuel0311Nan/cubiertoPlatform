/**
 * PLT-09, "Entrar como": textos del superadmin para entrar en el panel de un local y del aviso que
 * ve dentro del panel mientras tanto.
 */
export const support = {
  admin: {
    title: "Entrar en su panel",
    intro: "Ves su panel como lo ve su responsable, para ayudarle con lo que no sepa hacer. Empiezas en solo lectura: para guardar algo tendrás que confirmarlo. Todo queda registrado.",
    reasonLabel: "Motivo",
    reasonHint: "Obligatorio, de 3 a 200 caracteres. Por ejemplo: me llama porque no sabe cerrar el día 24.",
    submit: "Entrar en su panel",
    duration: (minutes: number) => `La entrada dura ${minutes} minutos. Luego vuelves a tu panel.`,
    errors: {
      REASON_REQUIRED: "Escribe el motivo de la entrada (de 3 a 200 caracteres).",
      TENANT_NOT_FOUND: "Este local ya no existe.",
      NOT_SUPERADMIN: "Solo el superadmin puede entrar en el panel de un local.",
    } as Record<string, string>,
    logTitle: "Últimas entradas",
    logEmpty: "Nadie ha entrado aún en su panel.",
    logActions: {
      "impersonation.start": "Entrada",
      "impersonation.write_enabled": "Permitió cambios",
      "impersonation.write_disabled": "Volvió a solo lectura",
      "impersonation.end": "Salida",
    } as Record<string, string>,
    stillInside: (name: string) => `Sigues dentro del panel de ${name}.`,
    backInside: "Volver a su panel",
    exit: "Salir de su panel",
  },
  banner: {
    label: "Entrada del superadmin",
    readOnly: (name: string) => `Estás en el panel de ${name} en solo lectura: no se guarda ningún cambio.`,
    canWrite: (name: string) => `Estás en el panel de ${name} con cambios permitidos: lo que guardes cambia su local de verdad.`,
    until: (time: string) => `Hasta las ${time}.`,
    exit: "Salir de su panel",
    allowSummary: "Permitir cambios",
    allowConfirm: (name: string) => `Confirmo que voy a guardar cambios en el panel de ${name}, a petición del local.`,
    allowSubmit: "Permitir cambios",
    backToReadOnly: "Volver a solo lectura",
    readOnlyBlocked: "No se ha guardado nada: estás en solo lectura. Si el local te lo ha pedido, permite cambios y vuelve a intentarlo.",
    confirmRequired: "Marca la casilla de confirmación para permitir cambios.",
    role: "Superadmin (soporte)",
  },
};
