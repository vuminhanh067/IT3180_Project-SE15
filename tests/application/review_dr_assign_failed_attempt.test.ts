/**
 * @file review_dr_assign_failed_attempt.test.ts
 * @description DR review (SE_18 – Vũ Minh Ánh): UC16 – đơn FAILED_ATTEMPT được gán đi giao thẳng,
 * bỏ qua bước nhập lại trạm (BR-04.02.02: chỉ gán đơn đang AT_HUB).
 * Repository giả lập dưới đây làm đúng như PrismaOrderRepository.assignOrdersBatch: cập nhật thẳng
 * trạng thái các đơn AT_HUB/FAILED_ATTEMPT sang OUT_FOR_DELIVERY, không đi qua entity.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CreateOrderUseCase } from '../../src/application/use-cases/orders';
import { AssignOrdersToShipperUseCase, MarkFailedAttemptUseCase, CheckInHubUseCase } from '../../src/application/use-cases/shipments';
import { InMemoryOrderRepository, InMemoryUserRepository, InMemoryHubRepository } from './mocks/in-memory-repositories';
import type { SecurityContext } from '../../src/application/interfaces/security-context.interface';
import { User } from '../../src/domain/entities/user.entity';
import { Hub } from '../../src/domain/entities/hub.entity';
import { PhoneNumber } from '../../src/domain/value-objects/phone-number.vo';
import { USER_ROLE } from '../../src/domain/constants/roles.constant';
import { USER_STATUS } from '../../src/domain/constants/user-status.constant';
import { HUB_STATUS } from '../../src/domain/constants/hub-status.constant';
import { ORDER_STATUS } from '../../src/domain/constants/order-status.constant';
import { PAYMENT_BY } from '../../src/domain/constants/payment.constant';
import { DELIVERY_FAILURE_REASON } from '../../src/domain/constants/failure-reasons.constant';

const staff: SecurityContext = { userId: 'staff-01', username: 'staff01', role: USER_ROLE.HUB_STAFF, hubId: 'hub-01' };
const shipper: SecurityContext = { userId: 'ship-01', username: 'shipper01', role: USER_ROLE.SHIPPER, hubId: 'hub-01' };

/** Giả lập hành vi của PrismaOrderRepository.assignOrdersBatch (updateMany, không qua entity). */
class PrismaLikeOrderRepository extends InMemoryOrderRepository {
  async assignOrdersBatch(
    orderIds: (string | number)[],
    shipperId: string | number,
  ): Promise<number> {
    let count = 0;
    for (const id of orderIds) {
      const order = await this.findById(id);
      if (!order) continue;
      const status = order.getCurrentStatus();
      if (status !== ORDER_STATUS.AT_HUB && status !== ORDER_STATUS.FAILED_ATTEMPT) continue;
      Reflect.set(order, 'currentStatus', ORDER_STATUS.OUT_FOR_DELIVERY);
      Reflect.set(order, 'assignedShipperId', shipperId);
      await this.save(order);
      count++;
    }
    return count;
  }
}

describe('DR review – UC16 gán đơn FAILED_ATTEMPT đi giao', () => {
  let orderRepo: PrismaLikeOrderRepository;
  let userRepo: InMemoryUserRepository;
  let hubRepo: InMemoryHubRepository;
  let orderId: string;
  let trackingCode: string;

  beforeEach(async () => {
    orderRepo = new PrismaLikeOrderRepository();
    userRepo = new InMemoryUserRepository();
    hubRepo = new InMemoryHubRepository();
    await hubRepo.save(new Hub({
      id: 'hub-01', code: 'HUB-HAN-01', name: 'Trạm Cầu Giấy', address: '10 Cầu Giấy', province: 'Hà Nội',
      district: 'Cầu Giấy', ward: 'Dịch Vọng', phone: PhoneNumber.create('02412345678'), status: HUB_STATUS.ACTIVE,
    }));
    await userRepo.save(new User({
      id: 'ship-01', username: 'shipper01', passwordHash: 'pass', fullName: 'Nguyễn Văn Shipper',
      email: 'shipper01@delivery.vn', phone: PhoneNumber.create('0912345678'), role: USER_ROLE.SHIPPER,
      status: USER_STATUS.ACTIVE, hubId: 'hub-01',
    }));
    const created = await new CreateOrderUseCase(orderRepo, hubRepo).execute({
      currentHubId: 'hub-01', senderName: 'Shop A', senderPhone: '0912345678', senderAddress: 'HN',
      receiverName: 'Khách B', receiverPhone: '0987654321', receiverAddress: 'HN', receiverProvince: 'Hà Nội',
      receiverDistrict: 'Cầu Giấy', weightGram: 500, lengthCm: 10, widthCm: 10, heightCm: 10,
      codAmount: 150000, paymentBy: PAYMENT_BY.RECEIVER,
    }, staff);
    assert.equal(created.success, true);
    if (!created.success) return;
    orderId = created.data.id;
    trackingCode = created.data.trackingCode;

    // Lần giao 1: gán đi giao rồi báo thất bại (không liên lạc được) → FAILED_ATTEMPT
    const first = await new AssignOrdersToShipperUseCase(orderRepo, userRepo)
      .execute({ orderIds: [orderId], shipperId: 'ship-01', hubId: 'hub-01' }, staff);
    assert.equal(first.success, true, 'lần gán đầu phải thành công');
    const failed = await new MarkFailedAttemptUseCase(orderRepo)
      .execute({ orderId, failureReason: DELIVERY_FAILURE_REASON.CUSTOMER_UNREACHABLE }, shipper);
    assert.equal(failed.success, true);
    assert.equal((await orderRepo.findById(orderId))?.getCurrentStatus(), ORDER_STATUS.FAILED_ATTEMPT);
  });

  it('TC-DR-06: đơn FAILED_ATTEMPT chưa nhập lại trạm thì KHÔNG được gán đi giao', async () => {
    const res = await new AssignOrdersToShipperUseCase(orderRepo, userRepo)
      .execute({ orderIds: [orderId], shipperId: 'ship-01', hubId: 'hub-01' }, staff);
    const order = await orderRepo.findById(orderId);
    assert.equal(res.success, false, 'đơn FAILED_ATTEMPT bị gán thẳng sang OUT_FOR_DELIVERY');
    assert.equal(order?.getCurrentStatus(), ORDER_STATUS.FAILED_ATTEMPT);
  });

  it('TC-DR-07 (hồi quy): nhập lại trạm (AT_HUB) rồi gán thì vẫn thành công', async () => {
    const back = await new CheckInHubUseCase(orderRepo, hubRepo).execute({ trackingCode, hubId: 'hub-01' }, staff);
    assert.equal(back.success, true, 'nhập kho lại phải thành công');
    const res = await new AssignOrdersToShipperUseCase(orderRepo, userRepo)
      .execute({ orderIds: [orderId], shipperId: 'ship-01', hubId: 'hub-01' }, staff);
    assert.equal(res.success, true);
    assert.equal((await orderRepo.findById(orderId))?.getCurrentStatus(), ORDER_STATUS.OUT_FOR_DELIVERY);
  });
});
