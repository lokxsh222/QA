CREATE PROCEDURE sp_GetCustomerProfile
    @CustomerId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT 
        c.CustomerId, c.FirstName, c.LastName, c.Email, c.Phone, c.CreatedDate,
        a.AddressLine1, a.City, a.State, a.ZipCode,
        m.MembershipLevel, m.Points, m.JoinDate
    FROM Customers c
    LEFT JOIN Addresses a ON c.CustomerId = a.CustomerId AND a.IsPrimary = 1
    LEFT JOIN Memberships m ON c.CustomerId = m.CustomerId
    WHERE c.CustomerId = @CustomerId AND c.IsActive = 1;
END;
GO

CREATE PROCEDURE sp_GetCustomerOrders
    @CustomerId INT,
    @StartDate DATE = NULL,
    @EndDate DATE = NULL,
    @PageSize INT = 20,
    @PageNumber INT = 1
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Offset INT = (@PageNumber - 1) * @PageSize;
    SELECT 
        o.OrderId, o.OrderDate, o.Status, o.TotalAmount, o.ShippingMethod,
        COUNT(oi.ItemId) AS ItemCount
    FROM Orders o
    INNER JOIN OrderItems oi ON o.OrderId = oi.OrderId
    WHERE o.CustomerId = @CustomerId
        AND (@StartDate IS NULL OR o.OrderDate >= @StartDate)
        AND (@EndDate IS NULL OR o.OrderDate <= @EndDate)
    GROUP BY o.OrderId, o.OrderDate, o.Status, o.TotalAmount, o.ShippingMethod
    ORDER BY o.OrderDate DESC
    OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO

CREATE PROCEDURE sp_CreateOrder
    @CustomerId INT,
    @Items OrderItemTableType READONLY,
    @ShippingMethod VARCHAR(50),
    @OrderId INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    BEGIN TRANSACTION;
    BEGIN TRY
        DECLARE @TotalAmount DECIMAL(10,2) = 0;
        SELECT @TotalAmount = SUM(i.Quantity * p.Price)
        FROM @Items i INNER JOIN Products p ON i.ProductId = p.ProductId;
        INSERT INTO Orders (CustomerId, OrderDate, Status, TotalAmount, ShippingMethod)
        VALUES (@CustomerId, GETDATE(), 'PENDING', @TotalAmount, @ShippingMethod);
        SET @OrderId = SCOPE_IDENTITY();
        INSERT INTO OrderItems (OrderId, ProductId, Quantity, UnitPrice)
        SELECT @OrderId, i.ProductId, i.Quantity, p.Price
        FROM @Items i INNER JOIN Products p ON i.ProductId = p.ProductId;
        UPDATE Memberships SET Points = Points + FLOOR(@TotalAmount) WHERE CustomerId = @CustomerId;
        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        ROLLBACK TRANSACTION;
        THROW;
    END CATCH;
END;
GO
