@ Thumb-2 callback for the v1.3 emulator. r0 points to a Nordic UART event.
.equ stock_ble,      0x35dc0
.equ write_pixel,    0x316f0
.equ scene_state,    0x20002ad8
.equ light_settings, 0x2000876e
.equ outer_count,    12
.equ inner_count,    10
@ Some stock presets write two additional driver slots after the two rings.
.equ driver_slots,   24
.equ pixel_opcode,   0xf1
.equ rgb_opcode,     0xf2
.equ packet_size,    4
.equ white_level,    100
.equ brightness,     10
.equ nus_notify,     0x2ed10
.equ nus_service,    0x20002c70

    ldrb r1, [r0]
    cmp r1, #0
    bne legacy
    ldrh r2, [r0, #0x14]
    cmp r2, #2
    blo ignore
    ldr r1, [r0, #0x10]
    ldrb r3, [r1]
    cmp r3, #0xff
    bne legacy
    ldrb r3, [r1, #1]
    cmp r3, #rgb_opcode
    beq rgb_pixel
    cmp r3, #pixel_opcode
    bne legacy
    cmp r2, #2
    beq capabilities
    cmp r2, #packet_size
    bne ignore
    ldrb r2, [r1, #2]
    subs r2, #1
    cmp r2, #outer_count
    bhs ignore
    ldrb r3, [r1, #3]
    subs r3, #1
    cmp r3, #inner_count
    bhs ignore

    push {r4, r5, r6, lr}
    sub sp, #8
    mov r4, r2
    add r5, r3, #outer_count
    @ An already queued stock animation tick skips drawing for scene 0xff
    @ and stops the timer when the active flag is clear.
    ldr r1, =scene_state
    movs r0, #0xff
    strb r0, [r1, #0x24]
    movs r6, #0
    strb r6, [r1, #0x25]
    ldr r1, =light_settings
    movs r0, #brightness
    strb r0, [r1, #4]
draw:
    movs r0, #0
    movs r1, #0
    movs r2, #0
    movs r3, #0
    cmp r6, r4
    beq white
    cmp r6, r5
    bne write
white:
    movs r3, #white_level
write:
    str r6, [sp]
    bl write_pixel
    adds r6, #1
    cmp r6, #driver_slots
    blo draw
    movs r0, #1
    adds r2, r4, #1
    sub r3, r5, #(outer_count - 1)
    b reply
@ Emulator extension: FF F2 slot R G B changes one zero-based visible slot.
rgb_pixel:
    cmp r2, #6
    bne ignore
    ldrb r2, [r1, #2]
    cmp r2, #(outer_count + inner_count)
    bhs ignore
    push {r4, r5, r6, lr}
    sub sp, #8
    mov r4, r1
    str r2, [sp]
    ldr r1, =scene_state
    movs r0, #0xff
    strb r0, [r1, #0x24]
    movs r3, #0
    strb r3, [r1, #0x25]
    ldr r1, =light_settings
    movs r0, #brightness
    strb r0, [r1, #4]
    ldrb r0, [r4, #3]
    ldrb r1, [r4, #4]
    ldrb r2, [r4, #5]
    bl write_pixel
    add sp, #8
    pop {r4, r5, r6, pc}
capabilities:
    push {r4, r5, r6, lr}
    sub sp, #8
    movs r0, #0
    movs r2, #outer_count
    movs r3, #inner_count
reply:
    movs r1, #0xff
    strb r1, [sp]
    movs r1, #pixel_opcode
    strb r1, [sp, #1]
    strb r0, [sp, #2]
    strb r2, [sp, #3]
    strb r3, [sp, #4]
    movs r0, #5
    strh r0, [sp, #6]
    ldr r3, =scene_state
    ldrh r3, [r3, #0x30]
    ldr r0, =nus_service
    mov r1, sp
    add r2, sp, #6
    bl nus_notify
    add sp, #8
    pop {r4, r5, r6, pc}
ignore:
    bx lr
legacy:
    b.w stock_ble
    .ltorg
