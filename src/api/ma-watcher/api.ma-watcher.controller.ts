import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { MaWatcherEngineService } from '../../ma-watcher/ma-watcher-engine.service';
import { MaWatcherSnapshot } from '../../ma-watcher/ma-watcher.types';
import { CreateMaWatcherDto, UpdateMaWatcherDto } from './dto/ma-watcher.dto';

@ApiTags('ma-watcher')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('api/ma-watcher')
export class ApiMaWatcherController {
  constructor(private readonly maWatcherEngine: MaWatcherEngineService) {}

  @Get()
  @ApiOperation({ summary: 'List all MA watchers with live snapshots' })
  @ApiResponse({ status: 200, description: 'MA watcher snapshots' })
  findAll(): MaWatcherSnapshot[] {
    return this.maWatcherEngine.getSnapshots();
  }

  @Get(':pair')
  @ApiOperation({ summary: 'Get one MA watcher snapshot' })
  @ApiParam({ name: 'pair', example: 'BTC-USDT' })
  findOne(@Param('pair') pair: string): MaWatcherSnapshot {
    const snapshot = this.maWatcherEngine.getSnapshotFor(pair);
    if (!snapshot) {
      throw new NotFoundException(`MA watcher for ${pair} not found`);
    }
    return snapshot;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create an MA watcher (disabled by default)' })
  @ApiResponse({ status: 201, description: 'MA watcher created' })
  async create(@Body() dto: CreateMaWatcherDto): Promise<MaWatcherSnapshot> {
    try {
      return await this.maWatcherEngine.createWatcher({
        pair: dto.pair,
        periods: dto.periods,
        timeframes: dto.timeframes,
        actionTimeframe: dto.actionTimeframe,
        buyRuleUid: dto.buyRuleUid ?? null,
        strongBuyRuleUid: dto.strongBuyRuleUid ?? null,
        sellRuleUid: dto.sellRuleUid ?? null,
      });
    } catch (err) {
      throw new BadRequestException(err.message);
    }
  }

  @Patch(':pair')
  @ApiOperation({
    summary: 'Update an MA watcher (on/off, periods, timeframes, rule links)',
  })
  @ApiParam({ name: 'pair', example: 'BTC-USDT' })
  async update(
    @Param('pair') pair: string,
    @Body() dto: UpdateMaWatcherDto,
  ): Promise<MaWatcherSnapshot> {
    if (!this.maWatcherEngine.getSnapshotFor(pair)) {
      throw new NotFoundException(`MA watcher for ${pair} not found`);
    }
    try {
      return await this.maWatcherEngine.updateWatcher(pair, dto);
    } catch (err) {
      throw new BadRequestException(err.message);
    }
  }

  @Delete(':pair')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an MA watcher' })
  @ApiParam({ name: 'pair', example: 'BTC-USDT' })
  async remove(@Param('pair') pair: string): Promise<void> {
    await this.maWatcherEngine.deleteWatcher(pair);
  }
}
