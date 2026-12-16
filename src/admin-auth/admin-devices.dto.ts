import { ApiProperty } from '@nestjs/swagger';

export class AdminDevice {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Chrome · macOS' })
  label!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastSeenAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: Date;

  @ApiProperty()
  remembered!: boolean;

  @ApiProperty()
  current!: boolean;
}
