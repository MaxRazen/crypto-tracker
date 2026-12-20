import {
  Controller,
  Post,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ApiOrdersService } from './api.orders.service';
import { ListExchangeOrdersDto } from './dto/list-exchange-orders.dto';
import { ListExchangeOrdersResponseDto } from './dto/list-exchange-orders.response.dto';
import { ListInternalOrdersDto } from './dto/list-local-orders.dto';
import { ListInternalOrdersResponseDto } from './dto/list-local-orders.response.dto';
import { PlaceOrderDto } from './dto/place-order.dto';
import { OrderService } from '../../order/order.service';

@ApiTags('orders')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('api/orders')
export class ApiOrderController {
  constructor(
    private readonly apiOrdersService: ApiOrdersService,
    private readonly orderService: OrderService,
  ) {}

  @Post('exchange/list')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Fetch orders from exchange',
    description:
      'Retrieves orders from the specified exchange, optionally filtered by date range, trading pair, and status',
  })
  @ApiResponse({
    status: 200,
    description: 'Orders retrieved successfully',
    type: ListExchangeOrdersResponseDto,
  })
  async listExchangeOrders(@Body() dto: ListExchangeOrdersDto) {
    return this.apiOrdersService.listExchangeOrders(dto);
  }

  @Post('internal/list')
  @ApiOperation({
    summary: 'List orders and positions from local DB',
    description:
      'Returns orders tracked internally with their local status, and all currently open positions',
  })
  @ApiResponse({
    status: 200,
    description: 'Local orders and positions retrieved successfully',
    type: ListInternalOrdersResponseDto,
  })
  async listInternalOrders(@Body() dto: ListInternalOrdersDto) {
    return this.apiOrdersService.listInternalOrders(dto);
  }

  @Post('place')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Place an order explicitly',
    description:
      'Returns the order (check status / errorMessage), or a dry-run preview outside live mode',
  })
  async place(@Body() dto: PlaceOrderDto) {
    return this.orderService.placeManualOrder(dto, 'manual');
  }

  @Post(':uid/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an open order on the exchange and locally' })
  async cancel(@Param('uid') uid: string) {
    return this.orderService.cancelOrder(uid);
  }
}
